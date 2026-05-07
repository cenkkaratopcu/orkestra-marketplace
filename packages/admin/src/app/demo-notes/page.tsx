'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import { api } from '../../lib/api';

interface DemoNote {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

export default function DemoNotesPage() {
  const router = useRouter();
  const [items, setItems] = useState<DemoNote[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api<{ items: DemoNote[] }>('/api/v1/demo-notes');
      setItems(r.items);
      setErr(undefined);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/HTTP 401/.test(msg)) {
        router.push('/login');
        return;
      }
      setErr(msg);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setErr(undefined);
    try {
      await api<DemoNote>('/api/v1/demo-notes', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), body }),
      });
      setTitle('');
      setBody('');
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="section-h">
        <div>
          <h2>Ornek REST API</h2>
          <div className="desc">
            <code>GET</code> / <code>POST</code>{' '}
            <code className="code">/api/v1/demo-notes</code> — admin JWT gerekir
          </div>
        </div>
      </div>

      {err ? (
        <div
          className="card compact"
          style={{ marginBottom: 16, borderColor: 'rgba(255, 107, 107, 0.35)' }}
        >
          <span className="error">{err}</span>
        </div>
      ) : null}

      <div className="card" style={{ marginBottom: 20 }}>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label className="field" htmlFor="dn-title">
              Baslik
            </label>
            <input
              id="dn-title"
              value={title}
              onChange={(ev) => setTitle(ev.target.value)}
              maxLength={200}
              placeholder="Kisa bir baslik"
              disabled={saving}
            />
          </div>
          <div>
            <label className="field" htmlFor="dn-body">
              Icerik (istege bagli)
            </label>
            <textarea
              id="dn-body"
              value={body}
              onChange={(ev) => setBody(ev.target.value)}
              rows={4}
              maxLength={8000}
              placeholder="Not govdesi..."
              disabled={saving}
            />
          </div>
          <div className="row">
            <button type="submit" disabled={saving || !title.trim()}>
              {saving ? 'Kaydediliyor...' : 'Kaydet'}
            </button>
          </div>
        </form>
      </div>

      <div className="section-h">
        <h2>Kayitlar</h2>
      </div>

      {loading ? (
        <p className="muted">yukleniyor...</p>
      ) : items.length === 0 ? (
        <div className="empty">Henuz not yok. Yukaridan ilk kaydi ekleyin.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {items.map((n) => (
            <div key={n.id} className="card compact">
              <div className="muted" style={{ fontSize: 11, marginBottom: 8 }}>
                <time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString('tr-TR')}</time>
              </div>
              <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 600 }}>{n.title}</h3>
              {n.body ? <p style={{ margin: 0, lineHeight: 1.5, color: 'var(--fg)' }}>{n.body}</p> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
