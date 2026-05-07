import { createHash, randomBytes } from 'node:crypto';

import * as vscode from 'vscode';

import type { ApiClient } from './apiClient.js';
import type { ExtensionContextStore } from './store.js';

/**
 * Deeplink-assisted login flow.
 *
 * 1) Extension state + verifier uretir.
 * 2) Tarayicida backend'in /auth/cli/start sayfasini acar (verifier'in hash'i URL'de).
 * 3) Kullanici Cursor Dashboard'tan API key alir, formu submit eder, backend
 *    onaylar ve cursor:// deeplink ile tarayiciyi yonlendirir.
 * 4) Extension URI handler deeplink'i alir; verifier ile /auth/cli/exchange
 *    cagrisi yaparak gercek JWT'yi alir.
 */

export interface LoginFlowDeps {
  api: ApiClient;
  store: ExtensionContextStore;
  log: vscode.LogOutputChannel;
  backendUrl: () => string;
  /** Extension ID (publisher.name) - URI handler match icin kullanilir. */
  extensionId: string;
}

export interface LoginResult {
  token: string;
  user: { id: string; email: string; role: string };
  cursorApiKey: string;
}

interface PendingLoginInternal {
  state: string;
  verifier: string;
  resolve: (result: LoginResult) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  pollTimer?: NodeJS.Timeout;
  done: boolean;
}

export class LoginFlow {
  private pending: PendingLoginInternal | undefined = undefined;

  constructor(private readonly deps: LoginFlowDeps) {}

  /** VS Code URI handler: <scheme>://<extension-id>/auth?state=... */
  handleUri(uri: vscode.Uri): void {
    this.deps.log.info(`uri received: ${uri.toString()}`);
    // VS Code URI'lere `/path` ile geliyor; bazen path bos string olabilir
    // ve `state` query'de olur. Hem `/auth` hem de bos path durumunu kabul et.
    if (uri.path && !uri.path.startsWith('/auth') && uri.path !== '/' && uri.path !== '') {
      this.deps.log.warn(`unknown uri path: ${uri.path}`);
      return;
    }
    const params = new URLSearchParams(uri.query);
    const state = params.get('state');
    if (!state) {
      vscode.window.showWarningMessage('Orkestra: deeplink eksik (state yok).');
      return;
    }
    if (!this.pending || this.pending.state !== state) {
      vscode.window.showWarningMessage(
        'Orkestra: bu state ile bekleyen login yok. Lutfen "Orkestra: Cursor ile Giris" komutunu yeniden calistirin.',
      );
      return;
    }
    void this.exchange().catch((e) => {
      this.deps.log.error(`exchange error: ${e instanceof Error ? e.message : String(e)}`);
      vscode.window.showErrorMessage(
        `Orkestra: token al\u0131namad\u0131 - ${e instanceof Error ? e.message : String(e)}`,
      );
    });
  }

  private async exchange(): Promise<void> {
    if (!this.pending || this.pending.done) return;
    const pending = this.pending;
    pending.done = true;
    const { state, verifier, resolve, reject, timer, pollTimer } = pending;
    try {
      const r = await this.deps.api.post<LoginResult>('/auth/cli/exchange', { state, verifier });
      clearTimeout(timer);
      if (pollTimer) clearInterval(pollTimer);
      this.pending = undefined;
      resolve(r);
    } catch (e) {
      pending.done = false; // exchange basarisiz olursa polling devam edebilir
      clearTimeout(timer);
      if (pollTimer) clearInterval(pollTimer);
      this.pending = undefined;
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  }

  /**
   * Backend'i periyodik olarak poll eder; submit edildigi anda exchange yapar.
   * Bu, deeplink'in calismadigi ortamlarda (Linux'ta cursor:// MIME handler
   * eksik, Snap/Flatpak Firefox vb.) fallback olarak kullanilir. Deeplink
   * tetiklenirse zaten exchange ilk once orada olur, polling kapanir.
   */
  private startPolling(state: string): NodeJS.Timeout {
    const interval = setInterval(async () => {
      if (!this.pending || this.pending.state !== state || this.pending.done) {
        clearInterval(interval);
        return;
      }
      try {
        const r = await this.deps.api.get<{ ready: boolean }>(
          `/auth/cli/poll?state=${encodeURIComponent(state)}`,
        );
        if (r.ready) {
          this.deps.log.info('login polling: backend ready, exchanging...');
          await this.exchange();
        }
      } catch (e) {
        this.deps.log.warn(
          `polling error (devam ediyor): ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }, 2000);
    return interval;
  }

  /**
   * Kullaniciya tarayici uzerinden Cursor giris akisini sun. Promise login
   * tamamlaninca resolve eder; kullanici iptal ederse veya timeout dolarsa
   * reject olur.
   */
  async start(): Promise<LoginResult> {
    if (this.pending) {
      throw new Error('zaten devam eden bir login akisi var');
    }

    const verifier = randomBytes(32).toString('base64url');
    const verifierHash = createHash('sha256').update(verifier).digest('base64url');
    const state = randomBytes(16).toString('base64url');

    const redirect = `${vscode.env.uriScheme}://${this.deps.extensionId}/auth`;
    this.deps.log.info(`login redirect URI: ${redirect}`);

    const url = new URL(`${this.deps.backendUrl()}/auth/cli/start`);
    url.searchParams.set('state', state);
    url.searchParams.set('vh', verifierHash);
    url.searchParams.set('redirect', redirect);

    return await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          if (this.pending?.state === state && !this.pending.done) {
            const p = this.pending;
            this.pending = undefined;
            if (p.pollTimer) clearInterval(p.pollTimer);
            reject(new Error('login zaman a\u015fimina ugradi (10 dk)'));
          }
        },
        10 * 60 * 1000,
      );

      this.pending = { state, verifier, resolve, reject, timer, done: false };
      this.pending.pollTimer = this.startPolling(state);

      void vscode.env.openExternal(vscode.Uri.parse(url.toString())).then(
        (ok) => {
          if (!ok) {
            this.deps.log.warn('openExternal returned false; polling fallback devrede.');
          }
        },
        (e) => {
          this.deps.log.warn(
            `openExternal error: ${e instanceof Error ? e.message : String(e)} (polling fallback devrede)`,
          );
        },
      );

      vscode.window.showInformationMessage(
        'Orkestra: tarayicida form acildi. Doldurup submit edin; geri donmek icin Cursor sekmesine gecmeniz yeterli.',
      );
    });
  }

  cancel(): void {
    if (!this.pending) return;
    const p = this.pending;
    clearTimeout(p.timer);
    if (p.pollTimer) clearInterval(p.pollTimer);
    p.reject(new Error('login iptal edildi'));
    this.pending = undefined;
  }
}
