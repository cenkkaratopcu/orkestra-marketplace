'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { api, setToken } from '../../lib/api';

export default function LoginPage() {
  const [email, setEmail] = useState('admin@orkestra.local');
  const [apiKey, setApiKey] = useState('');
  const [err, setErr] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(undefined);
    setSubmitting(true);
    try {
      const r = await api<{ token: string; user: { role: string } }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, cursorApiKey: apiKey }),
      });
      if (r.user.role !== 'admin') {
        setErr('admin yetkisi gerekli');
        return;
      }
      setToken(r.token);
      router.push('/');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="card" style={{ width: 420, maxWidth: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div
          className="avatar"
          style={{ width: 36, height: 36, borderRadius: 8, fontSize: 16 }}
        >
          O
        </div>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>Orkestra Admin</h2>
          <div className="muted" style={{ fontSize: 12 }}>Marketplace yonetim paneli</div>
        </div>
      </div>

      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <label className="field">Email</label>
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin@firma.com"
            required
          />
        </div>
        <div>
          <label className="field">Cursor API Key</label>
          <input
            value={apiKey}
            type="password"
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="cursor_..."
            required
          />
          <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
            Anahtar{' '}
            <a
              href="https://cursor.com/dashboard/integrations"
              target="_blank"
              rel="noreferrer"
            >
              cursor.com/dashboard/integrations
            </a>{' '}
            sayfasindan alinir.
          </div>
        </div>
        {err && <div className="error" style={{ fontSize: 13 }}>{err}</div>}
        <button type="submit" disabled={submitting}>
          {submitting ? 'Giris yapiliyor...' : 'Giris'}
        </button>
      </form>
    </div>
  );
}
