'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { api } from '../lib/api';

interface Stats {
  agents: { total: number; approved: number; pending: number; rejected: number };
  users: { total: number; publishers: number; admins: number };
  sessions: { total: number; active: number };
  agentRuns: { total: number; running: number };
  bus: { totalMessages: number };
  audit: { last24h: number };
}

interface ActiveAgent {
  id: string;
  sessionId: string;
  status: string;
  role: string;
  startedAt: string;
  taskBrief: string | null;
  ownerEmail: string;
  cursorAgentId: string | null;
  agent: { slug: string; name: string; version: string };
}

interface RecentSession {
  id: string;
  status: string;
  ownerEmail: string;
  startedAt: string;
  finishedAt: string | null;
  agentCount: number;
  messageCount: number;
}

const REFRESH_MS = 7000;

export default function DashboardPage() {
  const router = useRouter();
  const [stats, setStats] = useState<Stats | undefined>();
  const [activeAgents, setActiveAgents] = useState<ActiveAgent[]>([]);
  const [recentSessions, setRecentSessions] = useState<RecentSession[]>([]);
  const [err, setErr] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<Date | undefined>();

  const reload = useCallback(async () => {
    try {
      const [s, a, r] = await Promise.all([
        api<Stats>('/admin/stats'),
        api<{ items: ActiveAgent[] }>('/admin/active-agents?limit=20'),
        api<{ items: RecentSession[] }>('/admin/sessions/recent?limit=10'),
      ]);
      setStats(s);
      setActiveAgents(a.items);
      setRecentSessions(r.items);
      setLastRefresh(new Date());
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
    reload();
    const t = setInterval(reload, REFRESH_MS);
    return () => clearInterval(t);
  }, [reload]);

  const cancelSession = async (id: string) => {
    if (!confirm('Bu session\'i iptal etmek istediginize emin misiniz?')) return;
    try {
      await api(`/admin/sessions/${id}/cancel`, { method: 'POST' });
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  if (loading && !stats) {
    return (
      <div className="empty">
        <div className="spinner" />
        <p>Dashboard yukleniyor...</p>
      </div>
    );
  }

  return (
    <div>
      <div className="section-h">
        <div>
          <h2>Dashboard</h2>
          <div className="desc">
            Marketplace genelindeki agent, oturum ve sistem aktivitesi.
            {lastRefresh && (
              <span className="muted">
                {' '}
                (son guncelleme: {lastRefresh.toLocaleTimeString()}, otomatik {REFRESH_MS / 1000}s)
              </span>
            )}
          </div>
        </div>
        <button type="button" className="refresh-btn" onClick={reload}>
          Yenile
        </button>
      </div>

      {err && <div className="card error" style={{ marginBottom: 16 }}>{err}</div>}

      {stats && (
        <div className="kpi-grid">
          <Kpi
            label="Aktif Agentlar"
            value={stats.agentRuns.running}
            sub={`${stats.agentRuns.total} toplam calistirma`}
            tone="violet"
          />
          <Kpi
            label="Aktif Sessionlar"
            value={stats.sessions.active}
            sub={`${stats.sessions.total} toplam`}
            tone=""
          />
          <Kpi
            label="Onayli Agent"
            value={stats.agents.approved}
            sub={`${stats.agents.total} marketplace toplami`}
            tone="ok"
          />
          <Kpi
            label="Bekleyen Onay"
            value={stats.agents.pending}
            sub={
              stats.agents.pending > 0 ? (
                <Link href="/agents?tab=pending">Inceleyin &rarr;</Link>
              ) : (
                'temiz'
              )
            }
            tone={stats.agents.pending > 0 ? 'warn' : 'ok'}
          />
          <Kpi
            label="Kullanicilar"
            value={stats.users.total}
            sub={`${stats.users.publishers} publisher / ${stats.users.admins} admin`}
            tone=""
          />
          <Kpi
            label="Bus Mesaji"
            value={stats.bus.totalMessages}
            sub="agent-agent toplam mesaj"
            tone=""
          />
          <Kpi
            label="Reddedilen"
            value={stats.agents.rejected}
            sub="onayda red alanlar"
            tone={stats.agents.rejected > 0 ? 'error' : ''}
          />
          <Kpi
            label="24s Audit"
            value={stats.audit.last24h}
            sub={
              <Link href="/audit">Timeline &rarr;</Link>
            }
            tone=""
          />
        </div>
      )}

      <div className="dash-grid">
        <div className="card">
          <div className="card-header">
            <h3>Aktif Agentlar</h3>
            <span className="muted">
              {activeAgents.length} calisan / bekleyen
            </span>
          </div>
          {activeAgents.length === 0 ? (
            <div className="empty">
              <p>Su an aktif agent yok.</p>
              <span className="muted" style={{ fontSize: 11 }}>
                Conductor bir cloud agent spawn ettiginde burada gorunur.
              </span>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="dense">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Rol</th>
                    <th>Owner</th>
                    <th>Durum</th>
                    <th>Sure</th>
                    <th>Session</th>
                  </tr>
                </thead>
                <tbody>
                  {activeAgents.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <div style={{ fontWeight: 500 }}>{a.agent.name}</div>
                        <div className="code">{a.agent.slug} v{a.agent.version}</div>
                      </td>
                      <td>{a.role}</td>
                      <td className="muted">{a.ownerEmail}</td>
                      <td>
                        <span className={`dot ${a.status}`} />
                        <span className={`pill ${a.status}`}>{a.status}</span>
                      </td>
                      <td className="muted">{relTime(a.startedAt)}</td>
                      <td className="code muted truncate" title={a.sessionId}>
                        {a.sessionId.slice(0, 8)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Son Sessionlar</h3>
            <span className="muted" style={{ fontSize: 12 }}>{recentSessions.length} kayit</span>
          </div>
          {recentSessions.length === 0 ? (
            <div className="empty">Henuz session yok.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {recentSessions.map((s) => (
                <div
                  key={s.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                  }}
                >
                  <span className={`dot ${s.status}`} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="truncate" style={{ fontSize: 13 }}>
                      {s.ownerEmail}
                    </div>
                    <div className="muted code">
                      {s.id.slice(0, 8)} - {s.agentCount} agent / {s.messageCount} mesaj
                    </div>
                  </div>
                  <span className={`pill ${s.status}`}>{s.status}</span>
                  <span className="muted" style={{ fontSize: 11, minWidth: 64, textAlign: 'right' }}>
                    {relTime(s.startedAt)}
                  </span>
                  {s.status === 'active' && (
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => cancelSession(s.id)}
                      title="Session\'i iptal et"
                    >
                      Durdur
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: number;
  sub: React.ReactNode;
  tone: '' | 'warn' | 'ok' | 'error' | 'violet';
}) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="accent-bar" />
      <div className="label">{label}</div>
      <div className="value">{value.toLocaleString('tr-TR')}</div>
      <div className="sub">{sub}</div>
    </div>
  );
}

function relTime(iso: string): string {
  const d = new Date(iso).getTime();
  const diff = Date.now() - d;
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}sn`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}dk`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}sa`;
  const dd = Math.floor(h / 24);
  return `${dd}g`;
}
