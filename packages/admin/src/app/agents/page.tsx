'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { api } from '../../lib/api';

interface AgentSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  capabilities: string[];
  status: string;
  ownerEmail?: string;
  latestVersionId: string | null;
  latestVersion: string | null;
  updatedAt: string;
}

interface AgentDetail extends AgentSummary {
  manifest: Record<string, unknown>;
  versions: Array<{ id: string; version: string; createdAt: string; approved: boolean }>;
}

const TABS = ['pending', 'approved', 'rejected', 'all'] as const;
type TabId = (typeof TABS)[number];

export default function AgentsPage() {
  const router = useRouter();
  const sp = useSearchParams();
  const initialTab = (sp?.get('tab') as TabId) ?? 'pending';
  const [tab, setTab] = useState<TabId>(TABS.includes(initialTab) ? initialTab : 'pending');
  const [items, setItems] = useState<AgentSummary[]>([]);
  const [selected, setSelected] = useState<AgentDetail | undefined>();
  const [comment, setComment] = useState('');
  const [err, setErr] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const qs = tab === 'all' ? '' : `status=${tab}&`;
      const r = await api<{ items: AgentSummary[] }>(`/agents?${qs}limit=200`);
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
  }, [tab, router]);

  useEffect(() => {
    reload();
  }, [reload]);

  const decide = async (decision: 'approve' | 'reject') => {
    if (!selected) return;
    try {
      await api(`/agents/${selected.id}/versions/${selected.latestVersionId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, comment: comment || undefined }),
      });
      setSelected(undefined);
      setComment('');
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const openDetail = async (id: string) => {
    try {
      const r = await api<AgentDetail>(`/agents/${id}`);
      setSelected(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const filtered = search
    ? items.filter((a) =>
        [a.slug, a.name, a.description, ...(a.capabilities || [])]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase()),
      )
    : items;

  return (
    <div>
      <div className="section-h">
        <div>
          <h2>Agents</h2>
          <div className="desc">Marketplace agent kataloğu, onay & yönetim.</div>
        </div>
        <input
          placeholder="ara: slug, name, capability..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: 280 }}
        />
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            className={`tab ${tab === t ? 'active' : ''}`}
            onClick={() => setTab(t)}
          >
            {labelFor(t)}
          </button>
        ))}
      </div>

      {err && <div className="card error" style={{ marginBottom: 12 }}>{err}</div>}

      {loading ? (
        <div className="empty"><div className="spinner" /></div>
      ) : filtered.length === 0 ? (
        <div className="card empty">
          <div className="em-icon">{tab === 'pending' ? 'Onay bekleyen yok.' : 'Sonuc yok.'}</div>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Slug</th>
                <th>Name</th>
                <th>Owner</th>
                <th>Capabilities</th>
                <th>Status</th>
                <th>Updated</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => (
                <tr key={a.id}>
                  <td><span className="code">{a.slug}</span></td>
                  <td>
                    <div style={{ fontWeight: 500 }}>{a.name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>v{a.latestVersion ?? '?'}</div>
                  </td>
                  <td className="muted">{a.ownerEmail ?? '-'}</td>
                  <td>
                    {a.capabilities.slice(0, 4).map((c) => (
                      <span key={c} className="cap">{c}</span>
                    ))}
                    {a.capabilities.length > 4 && (
                      <span className="muted">+{a.capabilities.length - 4}</span>
                    )}
                  </td>
                  <td><span className={`pill ${a.status}`}>{a.status}</span></td>
                  <td className="muted" style={{ fontSize: 12 }}>
                    {new Date(a.updatedAt).toLocaleString('tr-TR')}
                  </td>
                  <td>
                    <button className="ghost small" onClick={() => openDetail(a.id)}>
                      Incele
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            justifyContent: 'flex-end',
            zIndex: 50,
          }}
          onClick={() => setSelected(undefined)}
        >
          <div
            className="card"
            style={{
              width: 600,
              maxWidth: '90vw',
              height: '100vh',
              overflow: 'auto',
              borderRadius: 0,
              borderRight: 'none',
              borderTop: 'none',
              borderBottom: 'none',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{selected.name}</h3>
              <span className={`pill ${selected.status}`}>{selected.status}</span>
              <div className="spacer" />
              <button className="ghost small" onClick={() => setSelected(undefined)}>
                Kapat
              </button>
            </div>
            <div className="muted code">
              {selected.slug} - v{selected.latestVersion}
            </div>
            <p>{selected.description}</p>
            <div style={{ marginBottom: 16 }}>
              {selected.capabilities.map((c) => (
                <span key={c} className="cap">{c}</span>
              ))}
            </div>
            <h4 style={{ fontSize: 13, color: 'var(--muted)' }}>Manifest</h4>
            <pre>{JSON.stringify(selected.manifest, null, 2)}</pre>
            <h4 style={{ fontSize: 13, color: 'var(--muted)' }}>Versiyonlar</h4>
            <ul style={{ fontSize: 13, lineHeight: 1.7 }}>
              {selected.versions.map((v) => (
                <li key={v.id}>
                  v{v.version} - {new Date(v.createdAt).toLocaleString('tr-TR')}{' '}
                  {v.approved ? <span className="ok">(approved)</span> : <span className="muted">(unapproved)</span>}
                </li>
              ))}
            </ul>
            {selected.status === 'pending' && (
              <div>
                <label className="field" style={{ marginTop: 12 }}>Karar notu (opsiyonel)</label>
                <textarea
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="onay/red sebebi"
                />
                <div className="row" style={{ marginTop: 12 }}>
                  <button onClick={() => decide('approve')}>Onayla</button>
                  <button className="danger" onClick={() => decide('reject')}>
                    Reddet
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function labelFor(t: TabId): string {
  switch (t) {
    case 'pending': return 'Pending';
    case 'approved': return 'Approved';
    case 'rejected': return 'Rejected';
    case 'all': return 'All';
  }
}
