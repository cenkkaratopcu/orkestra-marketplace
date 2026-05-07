import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import './styles.css';
import { vscode } from './vscodeApi';

interface AgentSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  capabilities: string[];
  tags: string[];
  status: string;
  ownerEmail?: string;
  latestVersion: string | null;
}

interface AgentDetail extends AgentSummary {
  manifest: Record<string, unknown>;
}

const SAMPLE_MANIFEST = `name: my-agent
display_name: My Agent
version: 0.1.0
description: |
  Bir cumlede ne yapacagini anlat (en az 10 karakter).
capabilities: [example]
model:
  id: composer-2
system_prompt: |
  Sen bir <rolun>'sun. Kurallarin:
  - ...
mcp_servers:
  - name: orchestra-bus
examples:
  - input: "ornek girdi"
    expected_behavior: "ornek davranis"
`;

type Tab = 'browse' | 'publish';

const App: React.FC = () => {
  const [tab, setTab] = useState<Tab>('browse');
  const [list, setList] = useState<AgentSummary[]>([]);
  const [selected, setSelected] = useState<AgentDetail | undefined>();
  const [search, setSearch] = useState('');
  const [yaml, setYaml] = useState(SAMPLE_MANIFEST);
  const [validation, setValidation] = useState<{ ok: boolean; message?: string } | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    vscode.postMessage({ type: 'list' });
    const onMsg = (e: MessageEvent) => {
      const data = e.data as { type: string; data?: unknown; result?: unknown; message?: string };
      if (data.type === 'list') {
        const d = data.data as { items?: AgentSummary[] };
        setList(d.items ?? []);
      } else if (data.type === 'detail') {
        setSelected(data.data as AgentDetail);
      } else if (data.type === 'validateResult') {
        const r = data.result as { ok: boolean; message?: string };
        setValidation(r);
      } else if (data.type === 'publishOk') {
        setYaml(SAMPLE_MANIFEST);
        setTab('browse');
        vscode.postMessage({ type: 'list' });
      } else if (data.type === 'error') {
        setError(data.message ?? 'bilinmeyen hata');
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  return (
    <div className="layout">
      <div className="tabs">
        <button className={tab === 'browse' ? 'active' : ''} onClick={() => setTab('browse')}>
          Bul
        </button>
        <button className={tab === 'publish' ? 'active' : ''} onClick={() => setTab('publish')}>
          Yayinla
        </button>
      </div>
      {error && (
        <div className="msg error" style={{ margin: 8 }}>
          {error}
        </div>
      )}
      {tab === 'browse' && (
        <>
          <div className="toolbar">
            <input
              placeholder="ara..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') vscode.postMessage({ type: 'list', q: search });
              }}
            />
            <button onClick={() => vscode.postMessage({ type: 'list', q: search })}>
              Ara
            </button>
          </div>
          <div className="list">
            {list.map((a) => (
              <div
                key={a.id}
                className="card"
                onClick={() => vscode.postMessage({ type: 'detail', id: a.id })}
              >
                <div className="name">
                  {a.name} <span style={{ fontSize: 10, opacity: 0.7 }}>v{a.latestVersion ?? '?'} - {a.status}</span>
                </div>
                <div className="meta">{a.ownerEmail ?? a.slug}</div>
                <div style={{ marginTop: 4, fontSize: 12 }}>{a.description.slice(0, 200)}</div>
                <div className="caps">
                  {a.capabilities.slice(0, 8).map((c) => (
                    <span key={c} className="cap">{c}</span>
                  ))}
                </div>
              </div>
            ))}
            {list.length === 0 && (
              <div style={{ opacity: 0.6, padding: 16 }}>Henuz agent yok.</div>
            )}
          </div>
          {selected && (
            <div className="modal" onClick={() => setSelected(undefined)}>
              <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
                <h3>{selected.name}</h3>
                <div className="meta">{selected.slug} - v{selected.latestVersion} - {selected.status}</div>
                <p>{selected.description}</p>
                <div className="caps">
                  {selected.capabilities.map((c) => (
                    <span key={c} className="cap">{c}</span>
                  ))}
                </div>
                <details style={{ marginTop: 8 }}>
                  <summary>Manifest</summary>
                  <pre style={{ maxHeight: 240, overflow: 'auto', fontSize: 11 }}>
                    {JSON.stringify(selected.manifest, null, 2)}
                  </pre>
                </details>
                <div className="actions">
                  <button className="ghost" onClick={() => setSelected(undefined)}>
                    Kapat
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
      {tab === 'publish' && (
        <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            Manifest YAML formatinda yazip dogrulayin, sonra yayinlayin. Onaya
            duser; admin reviewer onaylayinca marketplace'te gozukur.
          </div>
          <textarea
            style={{ minHeight: 320 }}
            value={yaml}
            onChange={(e) => {
              setYaml(e.target.value);
              setValidation(undefined);
            }}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="ghost"
              onClick={() => vscode.postMessage({ type: 'validateManifest', yaml })}
            >
              Dogrula
            </button>
            <button
              disabled={validation && !validation.ok}
              onClick={() => vscode.postMessage({ type: 'publish', yaml })}
            >
              Yayinla
            </button>
          </div>
          {validation && (
            <div className={`msg ${validation.ok ? 'bus' : 'error'}`}>
              {validation.ok ? 'manifest gecerli.' : `gecersiz: ${validation.message}`}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<App />);
