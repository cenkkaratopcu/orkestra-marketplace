import { createHash, randomBytes } from 'node:crypto';

import type { FastifyPluginAsync } from 'fastify';

import { OrkestraError } from '@orkestra/shared/errors';

import { encryptSecret } from '../crypto.js';
import { getPrisma } from '../db.js';

/**
 * Deeplink-assisted login flow.
 *
 * Akis:
 *   1) Extension state + verifier uretir, verifier_hash'i query param ile
 *      tarayiciya iletir: GET /auth/cli/start?state=XXX&vh=YYY
 *   2) Tarayicida HTML form acilir; kullanici Cursor Dashboard linkinden
 *      API key alir, email + key paste edip Submit eder.
 *   3) POST /auth/cli/submit dogrulamayi yapar, state map'e kaydeder ve
 *      "redirecting..." HTML doner: cursor://orkestra.orkestra-marketplace/auth?state=XXX
 *   4) Extension URI handler bu deeplink'i alir, POST /auth/cli/exchange ile
 *      verifier'i sunar, JWT token doner.
 *
 * State map memory'de tutulur (MVP). TTL: 10 dakika. Tek kullanim.
 */

interface PendingFlow {
  verifierHash: string;
  expiresAt: number;
  /** Set after submit. */
  result?: {
    token: string;
    user: { id: string; email: string; role: string };
    /**
     * Cursor API key plaintext - SADECE exchange sirasinda extension'a
     * iletilir (verifier dogrulamasiyla), boylece local SDK Agent.create
     * cagrisi yapilabilir. State exchange'ten sonra silinir.
     */
    cursorApiKey: string;
  };
}

const STATES = new Map<string, PendingFlow>();
const TTL_MS = 10 * 60 * 1000;

function sweep(): void {
  const now = Date.now();
  for (const [k, v] of STATES) {
    if (v.expiresAt < now) STATES.delete(k);
  }
}

function hashVerifier(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export const authCliRoutes: FastifyPluginAsync = async (app) => {
  /**
   * 1) Extension acar tarayicida.
   */
  app.get('/auth/cli/start', async (req, reply) => {
    sweep();
    const q = req.query as { state?: string; vh?: string; redirect?: string };
    if (!q.state || !q.vh) {
      reply.status(400).type('text/html').send(htmlError('state ve vh parametreleri gerekli'));
      return;
    }
    if (!STATES.has(q.state)) {
      STATES.set(q.state, {
        verifierHash: q.vh,
        expiresAt: Date.now() + TTL_MS,
      });
    }
    if (!q.redirect) {
      reply.status(400).type('text/html').send(htmlError('redirect parametresi gerekli (extension URI handler)'));
      return;
    }
    reply.type('text/html').send(htmlForm({ state: q.state, redirectTo: q.redirect }));
  });

  /**
   * 2) Form submit. API key'i alir, Cursor.me ile dogrular, state'i tamamlar.
   */
  app.post('/auth/cli/submit', async (req, reply) => {
    sweep();
    const body = req.body as { state?: string; email?: string; cursorApiKey?: string; redirect?: string };
    if (!body.state || !body.email || !body.cursorApiKey) {
      reply.status(400).type('text/html').send(htmlError('state, email ve cursorApiKey gerekli'));
      return;
    }
    const pending = STATES.get(body.state);
    if (!pending) {
      reply.status(400).type('text/html').send(htmlError('state bulunamadi veya suresi gecti. Extension\'da tekrar baslatin.'));
      return;
    }
    if (pending.result) {
      reply.status(409).type('text/html').send(htmlError('bu state zaten tamamlanmis'));
      return;
    }
    if (body.cursorApiKey.length < 20) {
      reply.status(400).type('text/html').send(htmlError('Cursor API key gecersiz (cok kisa).'));
      return;
    }

    // Cursor API key dogrulamasi (best-effort): Cursor.me ile call yap.
    let cursorVerifiedEmail: string | undefined;
    try {
      const { Cursor } = await import('@cursor/sdk');
      const me = await Cursor.me({ apiKey: body.cursorApiKey });
      cursorVerifiedEmail = me.userEmail;
    } catch (e) {
      reply.status(400).type('text/html').send(
        htmlError(
          `Cursor API key dogrulanamadi: ${e instanceof Error ? e.message : String(e)}`,
        ),
      );
      return;
    }

    const prisma = getPrisma();
    const user = await prisma.user.upsert({
      where: { email: body.email },
      create: {
        email: body.email,
        role: 'user',
        cursorApiKeyEnc: encryptSecret(body.cursorApiKey),
      },
      update: { cursorApiKeyEnc: encryptSecret(body.cursorApiKey) },
    });

    const token = await app.jwt.sign(
      { sub: user.id, email: user.email, role: user.role, kind: 'app' },
      { expiresIn: '7d' },
    );

    pending.result = {
      token,
      user: { id: user.id, email: user.email, role: user.role },
      cursorApiKey: body.cursorApiKey,
    };

    if (!body.redirect) {
      reply.status(400).type('text/html').send(htmlError('redirect parametresi gerekli'));
      return;
    }
    const finalUrl = `${body.redirect}?state=${encodeURIComponent(body.state)}`;

    reply.type('text/html').send(
      htmlSuccess({
        redirect: finalUrl,
        ...(cursorVerifiedEmail ? { cursorVerifiedEmail } : {}),
      }),
    );
  });

  /**
   * 3) Extension exchange: state + verifier verir, JWT alir. Tek kullanimlik.
   */
  app.post('/auth/cli/exchange', async (req) => {
    sweep();
    const body = req.body as { state?: string; verifier?: string };
    if (!body.state || !body.verifier) {
      throw new OrkestraError('VALIDATION_ERROR', 'state ve verifier gerekli');
    }
    const pending = STATES.get(body.state);
    if (!pending) {
      throw new OrkestraError('NOT_FOUND', 'state bulunamadi (suresi gecmis olabilir)');
    }
    if (!pending.result) {
      throw new OrkestraError('CONFLICT', 'henuz submit edilmedi');
    }
    if (hashVerifier(body.verifier) !== pending.verifierHash) {
      throw new OrkestraError('FORBIDDEN', 'verifier eslesmedi');
    }

    const result = pending.result;
    STATES.delete(body.state);
    return result;
  });

  /**
   * Yardimci endpoint: tarayicidan extension'a hizla geri donmeyi
   * kolaylastirmak icin bir QR/copy gosterir (gelecek phase).
   */
  app.get('/auth/cli/poll', async (req) => {
    sweep();
    const q = req.query as { state?: string };
    if (!q.state) throw new OrkestraError('VALIDATION_ERROR', 'state gerekli');
    const p = STATES.get(q.state);
    if (!p) return { ready: false, reason: 'unknown' };
    return { ready: Boolean(p.result) };
  });
};

// Yeni state olusturmak icin yardimci (extension veya CLI tool kullanabilir).
export function createPendingFlow(verifier: string): { state: string } {
  sweep();
  const state = randomBytes(16).toString('base64url');
  STATES.set(state, {
    verifierHash: hashVerifier(verifier),
    expiresAt: Date.now() + TTL_MS,
  });
  return { state };
}

// =====================================================================
// HTML render (no template engine; minimal CSP-friendly markup)
// =====================================================================

function htmlForm(args: { state: string; redirectTo: string }): string {
  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <title>Orkestra - Cursor Login</title>
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      font-family: system-ui, -apple-system, sans-serif; background: #0e0f12; color: #e8eaef; }
    .card { background: #15171c; border: 1px solid #262931; border-radius: 10px; padding: 32px;
      width: 100%; max-width: 420px; box-shadow: 0 18px 60px rgba(0,0,0,0.4); }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .sub { color: #9aa0aa; font-size: 13px; margin-bottom: 20px; }
    label { display: block; font-size: 12px; color: #9aa0aa; margin: 14px 0 6px; }
    input { width: 100%; padding: 10px 12px; background: #1c1f26; color: #e8eaef;
      border: 1px solid #262931; border-radius: 6px; font: inherit; box-sizing: border-box; }
    input:focus { outline: 2px solid #4f8cff; outline-offset: 0; border-color: transparent; }
    .row { display: flex; gap: 8px; margin-top: 18px; }
    .btn { flex: 1; padding: 10px; border: none; border-radius: 6px; font: inherit; cursor: pointer; font-weight: 500; }
    .primary { background: #4f8cff; color: white; }
    .secondary { background: transparent; color: #e8eaef; border: 1px solid #262931; text-align: center; text-decoration: none; line-height: 24px; }
    .err { color: #ff6b6b; font-size: 13px; margin-top: 8px; min-height: 18px; }
    .pro { background: rgba(79,140,255,0.1); border: 1px solid #2a3548; padding: 10px 12px; border-radius: 6px; font-size: 12px; color: #b8c5e0; margin-top: 18px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Cursor ile Giris</h1>
    <p class="sub">Orkestra'yi kendi Cursor Pro / Business hesabin ile baglayalim.</p>
    <p>1) Su butonla Cursor Dashboard'u acin ve <strong>"Create New API Key"</strong> deyin:</p>
    <a class="btn secondary" target="_blank" rel="noopener noreferrer"
       href="https://cursor.com/dashboard/integrations">Cursor Dashboard / Integrations</a>
    <p style="margin-top:18px;">2) Olusan key'i ve emailinizi asagiya yapistirin:</p>
    <form id="f" autocomplete="off">
      <input type="hidden" name="state" value="${escapeHtml(args.state)}" />
      <input type="hidden" name="redirect" value="${escapeHtml(args.redirectTo)}" />
      <label>Email</label>
      <input name="email" type="email" required placeholder="ornek@firma.com" />
      <label>Cursor API Key</label>
      <input name="cursorApiKey" type="password" required placeholder="cursor_..." />
      <div class="err" id="err"></div>
      <div class="row">
        <button class="btn primary" type="submit">Cursor ile Baglan</button>
      </div>
    </form>
    <div class="pro">
      Cursor Pro hesabin var mi? Ayni dashboard'tan API key alabilirsin; SDK runs Pro
      kotani kullanir. Bu key sadece yetkilendirme icin; backend'de AES-256 ile sifrelenip
      saklanir, baska kullanici ile paylasilmaz.
    </div>
  </div>
  <script>
    const f = document.getElementById('f');
    const err = document.getElementById('err');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      const fd = new FormData(f);
      const body = {
        state: fd.get('state'),
        redirect: fd.get('redirect'),
        email: fd.get('email'),
        cursorApiKey: fd.get('cursorApiKey'),
      };
      const r = await fetch('/auth/cli/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const text = await r.text();
      if (!r.ok) {
        err.textContent = 'Hata: ' + r.status;
        document.body.innerHTML = text;
        return;
      }
      document.open();
      document.write(text);
      document.close();
    });
  </script>
</body>
</html>`;
}

function htmlSuccess(args: { redirect: string; cursorVerifiedEmail?: string }): string {
  const verified = args.cursorVerifiedEmail
    ? `<p class="muted">Cursor hesabi: <strong>${escapeHtml(args.cursorVerifiedEmail)}</strong></p>`
    : '';
  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <title>Orkestra - Bagli</title>
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; font-family: system-ui; background:#0e0f12; color:#e8eaef; }
    .card { text-align:center; max-width:460px; padding:28px; border:1px solid #262931; border-radius:10px; background:#15171c; }
    h1 { margin:0 0 8px; }
    .ok { color:#6cba6c; font-size:42px; line-height:1; margin-bottom:6px; }
    .muted { color:#9aa0aa; font-size:13px; line-height:1.5; }
    .hint { margin-top:14px; padding:10px 14px; background:rgba(108,171,217,0.08); border:1px solid rgba(108,171,217,0.3); border-radius:6px; font-size:13px; color:#b8c5e0; text-align:left; }
    a.btn { display:inline-block; margin-top:14px; padding:8px 14px; border:1px solid #262931; border-radius:6px; color:#e8eaef; text-decoration:none; font-size:13px; }
    a.btn:hover { border-color:#4f8cff; }
  </style>
</head>
<body>
  <div class="card">
    <div class="ok">&check;</div>
    <h1>Bagli</h1>
    ${verified}
    <p class="muted">
      Backend Cursor anahtarinizi dogruladi ve sakladi.<br/>
      <strong>Cursor IDE sekmesine gecebilirsiniz</strong> &mdash; eklenti
      arka planda otomatik token alacak (1-2 saniye).
    </p>
    <div class="hint">
      <strong>Tamamen kapatabilirsiniz:</strong> Bu sekme bir is gormez artik.
      Eklenti backend'i polling ile sorguladigi icin, tarayici acik kalmasi
      gerekmiyor.
    </div>
    <a class="btn" href="${escapeHtml(args.redirect)}">cursor:// linkini dene</a>
  </div>
</body>
</html>`;
}

function htmlError(msg: string): string {
  return `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"/><title>Hata</title><style>
body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; font-family: system-ui; background:#0e0f12; color:#e8eaef; }
.card { text-align:center; padding:24px; max-width:420px; border:1px solid #ff6b6b; border-radius:8px; }
h1 { color:#ff6b6b; margin:0 0 8px; }
</style></head><body><div class="card"><h1>Hata</h1><p>${escapeHtml(msg)}</p></div></body></html>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
