'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import { api } from '../../lib/api';

interface AuditRow {
  id: string;
  action: string;
  resource: string | null;
  actorEmail: string | null;
  detailsJson: unknown;
  createdAt: string;
}

export default function AuditPage() {
  const router = useRouter();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [err, setErr] = useState<string | undefined>();
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api<{ items: AuditRow[] }>(
        `/admin/audit?limit=200${filter ? `&action=${encodeURIComponent(filter)}` : ''}`,
      );
      setRows(r.items);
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
  }, [filter, router]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <div className="section-h">
        <div>
          <h2>Audit Log</h2>
          <div className="desc">Sistemdeki kritik islem zaman cizelgesi.</div>
        </div>
        <div className="row">
          <input
            placeholder="action: agent.publish, user.update..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={{ width: 280 }}
          />
          <button className="ghost" onClick={load}>Filtrele</button>
        </div>
      </div>

      {err && <div className="card error" style={{ marginBottom: 12 }}>{err}</div>}

      {loading ? (
        <div className="empty"><div className="spinner" /></div>
      ) : rows.length === 0 ? (
        <div className="card empty">Kayit yok.</div>
      ) : (
        <div className="table-wrap">
          <table className="dense">
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Aktor</th>
                <th>Action</th>
                <th>Resource</th>
                <th>Detay</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                    {new Date(r.createdAt).toLocaleString('tr-TR')}
                  </td>
                  <td>{r.actorEmail ?? <span className="muted">system</span>}</td>
                  <td>
                    <span className="code">{r.action}</span>
                  </td>
                  <td className="code muted truncate">{r.resource ?? '-'}</td>
                  <td>
                    <details>
                      <summary className="muted" style={{ cursor: 'pointer', fontSize: 12 }}>
                        Goster
                      </summary>
                      <pre style={{ marginTop: 6 }}>
                        {typeof r.detailsJson === 'string'
                          ? r.detailsJson
                          : JSON.stringify(r.detailsJson, null, 2)}
                      </pre>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
