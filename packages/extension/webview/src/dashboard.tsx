import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';

import './styles.css';
import { vscode } from './vscodeApi';

interface Me {
  id: string;
  email: string;
  role: string;
  approvedPublisher: boolean;
}

interface MyStats {
  ownedAgents: { total: number; approved: number; pending: number };
  sessions: { total: number; active: number };
  activeAgentRuns: number;
  marketplace: { approved: number };
}

interface MySession {
  id: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  agentCount: number;
  messageCount: number;
  meta: { taskBrief?: string | null } | null;
  runningAgents: Array<{
    id: string;
    role: string;
    status: string;
    slug: string;
    name: string;
  }>;
}

interface MyAgent {
  id: string;
  slug: string;
  name: string;
  description: string;
  capabilities: string[];
  tags: string[];
  status: string;
  latestVersion: string | null;
  latestVersionApproved: boolean;
  updatedAt: string;
}

interface MarketAgent {
  id: string;
  slug: string;
  name: string;
  description: string;
  capabilities: string[];
  ownerEmail?: string;
  latestVersion: string | null;
  status: string;
}

type Tab = 'overview' | 'mine' | 'market';

const App: React.FC = () => {
  const [me, setMe] = useState<Me | undefined>();
  const [stats, setStats] = useState<MyStats | undefined>();
  const [mySessions, setMySessions] = useState<MySession[]>([]);
  const [myAgents, setMyAgents] = useState<MyAgent[]>([]);
  const [market, setMarket] = useState<MarketAgent[]>([]);
  const [marketSearch, setMarketSearch] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [tab, setTab] = useState<Tab>('overview');
  const [needsLogin, setNeedsLogin] = useState(false);

  useEffect(() => {
    refresh();
    const onMsg = (e: MessageEvent) => {
      const data = e.data as { type: string; data?: unknown; message?: string };
      if (data.type === 'me') setMe(data.data as Me);
      else if (data.type === 'stats') setStats(data.data as MyStats);
      else if (data.type === 'mySessions') {
        const r = data.data as { items: MySession[] };
        setMySessions(r.items);
      } else if (data.type === 'myAgents') {
        const r = data.data as { items: MyAgent[] };
        setMyAgents(r.items);
      } else if (data.type === 'marketplace') {
        const r = data.data as { items: MarketAgent[] };
        setMarket(r.items);
      } else if (data.type === 'needsLogin') {
        setNeedsLogin(true);
      } else if (data.type === 'error') {
        setError(data.message ?? 'bilinmeyen hata');
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const refresh = () => {
    setError(undefined);
    vscode.postMessage({ type: 'refresh' });
  };

  const startSession = () => vscode.postMessage({ type: 'startSession' });
  const openMarketplace = () => vscode.postMessage({ type: 'openMarketplace' });
  const openChat = (sessionId?: string) =>
    vscode.postMessage({ type: 'openChat', sessionId });
  const publishAgent = () => vscode.postMessage({ type: 'publishAgent' });
  const login = () => vscode.postMessage({ type: 'login' });
  const refreshMarket = (q?: string) =>
    vscode.postMessage({ type: 'searchMarketplace', q: q ?? marketSearch });

  const filteredMarket = useMemo(() => {
    if (!marketSearch.trim()) return market;
    const q = marketSearch.toLowerCase();
    return market.filter((a) =>
      [a.slug, a.name, a.description, ...(a.capabilities || [])]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [market, marketSearch]);

  if (needsLogin) {
    return (
      <div className="dash">
        <div className="empty-s" style={{ padding: 60 }}>
          <div style={{ fontSize: 18, marginBottom: 8 }}>Orkestra'ya hosgeldin</div>
          <div style={{ marginBottom: 16 }}>
            Devam etmek icin Cursor hesabinla giris yap.
          </div>
          <button onClick={login}>Cursor ile Giris Yap</button>
        </div>
      </div>
    );
  }

  return (
    <div className="dash">
      <div className="header">
        <div className="title">Orkestra Sefi</div>
        <div className="who">
          {me && (
            <>
              <span>{me.email}</span>
              <div className="avatar">{me.email.slice(0, 1).toUpperCase()}</div>
            </>
          )}
          <button className="ghost" onClick={refresh} title="yenile">
            ⟳
          </button>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="tab-bar">
        <button
          className={`tab-btn ${tab === 'overview' ? 'active' : ''}`}
          onClick={() => setTab('overview')}
        >
          Genel Bakis
        </button>
        <button
          className={`tab-btn ${tab === 'mine' ? 'active' : ''}`}
          onClick={() => setTab('mine')}
        >
          Benim Agentlarim ({myAgents.length})
        </button>
        <button
          className={`tab-btn ${tab === 'market' ? 'active' : ''}`}
          onClick={() => setTab('market')}
        >
          Marketplace ({market.length})
        </button>
      </div>

      {tab === 'overview' && (
        <>
          {stats && (
            <div className="kpi-row">
              <Tile
                label="Aktif Sessionlar"
                value={stats.sessions.active}
                sub={`${stats.sessions.total} toplam`}
                accent
              />
              <Tile
                label="Calisan Agentlar"
                value={stats.activeAgentRuns}
                sub="senin oturumlarinda"
              />
              <Tile
                label="Yayinladigin Agent"
                value={stats.ownedAgents.total}
                sub={`${stats.ownedAgents.approved} onayli / ${stats.ownedAgents.pending} bekliyor`}
              />
              <Tile
                label="Marketplace"
                value={stats.marketplace.approved}
                sub="kullanima hazir agent"
              />
            </div>
          )}

          <div className="action-bar">
            <button onClick={startSession}>+ Yeni Sef Oturumu</button>
            <button className="ghost" onClick={() => openChat()}>Mevcut Chat'i Ac</button>
            <button className="ghost" onClick={openMarketplace}>Marketplace</button>
            <button className="ghost" onClick={publishAgent}>Yeni Agent Yayinla</button>
          </div>

          <div className="body">
            <div className="panel">
              <div className="panel-h">
                <h3>Aktif Oturumlarim</h3>
                <span className="right">
                  {mySessions.filter((s) => s.status === 'active').length} aktif
                </span>
              </div>
              <div className="row-list">
                {mySessions.length === 0 && (
                  <div className="empty-s">
                    Henuz oturumun yok.
                    <br />
                    <button
                      onClick={startSession}
                      style={{ marginTop: 8 }}
                    >
                      Yeni oturum
                    </button>
                  </div>
                )}
                {mySessions.slice(0, 8).map((s) => (
                  <div key={s.id} className="row-item" onClick={() => openChat(s.id)}>
                    <span className={`dot-s ${s.status}`} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="name">
                        {s.meta?.taskBrief
                          ? s.meta.taskBrief.slice(0, 60) +
                            (s.meta.taskBrief.length > 60 ? '...' : '')
                          : `Oturum ${s.id.slice(0, 8)}`}
                      </div>
                      <div className="meta">
                        {s.agentCount} agent · {s.messageCount} mesaj · {relTime(s.startedAt)}
                        {s.runningAgents.length > 0 &&
                          ` · ${s.runningAgents.map((a) => a.slug).join(', ')}`}
                      </div>
                    </div>
                    <span className={`pill-s ${s.status}`}>{s.status}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel">
              <div className="panel-h">
                <h3>Marketplace Onerileri</h3>
                <span className="right" onClick={() => setTab('market')} style={{ cursor: 'pointer' }}>
                  Tumu →
                </span>
              </div>
              <div className="row-list">
                {market.slice(0, 6).map((a) => (
                  <div key={a.id} className="agent-card-mini">
                    <div className="row1">
                      <div className="name">{a.name}</div>
                      <span className="pill-s approved">v{a.latestVersion}</span>
                    </div>
                    <div className="desc">{a.description.slice(0, 120)}</div>
                    <div className="caps">
                      {a.capabilities.slice(0, 4).map((c) => (
                        <span key={c} className="cap">{c}</span>
                      ))}
                    </div>
                  </div>
                ))}
                {market.length === 0 && (
                  <div className="empty-s">Marketplace henuz bos. Yeni agent yayinla!</div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'mine' && (
        <div className="body full">
          <div className="action-bar" style={{ padding: 0 }}>
            <button onClick={publishAgent}>+ Yeni Agent Yayinla</button>
          </div>
          <div className="panel">
            <div className="panel-h">
              <h3>Yayinladigim Agentlar</h3>
              <span className="right">{myAgents.length} kayit</span>
            </div>
            {myAgents.length === 0 ? (
              <div className="empty-s">
                Henuz hic agent yayinlamadin.
                <br />
                <button onClick={publishAgent} style={{ marginTop: 10 }}>
                  Ilk agentini yayinla
                </button>
              </div>
            ) : (
              <div className="row-list">
                {myAgents.map((a) => (
                  <div key={a.id} className="agent-card-mini">
                    <div className="row1">
                      <div className="name">
                        {a.name}{' '}
                        <span style={{ color: 'var(--muted)', fontWeight: 400, fontSize: 11 }}>
                          {a.slug} v{a.latestVersion ?? '?'}
                        </span>
                      </div>
                      <span className={`pill-s ${a.status}`}>{a.status}</span>
                    </div>
                    <div className="desc">{a.description}</div>
                    <div className="caps">
                      {a.capabilities.map((c) => (
                        <span key={c} className="cap">{c}</span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'market' && (
        <div className="body full">
          <div className="panel">
            <div className="panel-h">
              <h3>Marketplace</h3>
              <span className="right">{filteredMarket.length} sonuc</span>
            </div>
            <div className="search-box">
              <input
                placeholder="ara: name, slug, description, capability..."
                value={marketSearch}
                onChange={(e) => setMarketSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') refreshMarket();
                }}
              />
            </div>
            {filteredMarket.length === 0 ? (
              <div className="empty-s">Sonuc yok.</div>
            ) : (
              <div className="row-list">
                {filteredMarket.map((a) => (
                  <div key={a.id} className="agent-card-mini">
                    <div className="row1">
                      <div className="name">
                        {a.name}{' '}
                        <span style={{ color: 'var(--muted)', fontWeight: 400, fontSize: 11 }}>
                          {a.slug} v{a.latestVersion ?? '?'}
                        </span>
                      </div>
                      <span className="pill-s approved">{a.status}</span>
                    </div>
                    <div className="desc">{a.description}</div>
                    <div className="caps">
                      {a.capabilities.map((c) => (
                        <span key={c} className="cap">{c}</span>
                      ))}
                    </div>
                    {a.ownerEmail && (
                      <div className="meta" style={{ fontSize: 10, marginTop: 4 }}>
                        @ {a.ownerEmail}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

function Tile({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: number;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className={`kpi-tile ${accent ? 'accent' : ''}`}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

function relTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}sn`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}dk`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}sa`;
  return `${Math.floor(h / 24)}g`;
}

createRoot(document.getElementById('root')!).render(<App />);
