import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import './styles.css';
import { vscode } from './vscodeApi';

interface ConductorEventBase {
  type: string;
}
interface AssistantText extends ConductorEventBase { type: 'assistant_text'; text: string }
interface UserMessage extends ConductorEventBase { type: 'user_message'; text: string }
interface AssistantToolUse extends ConductorEventBase { type: 'assistant_tool_use'; name: string; input: unknown }
interface AssistantStarted extends ConductorEventBase { type: 'assistant_started'; agentId: string; runId: string }
interface AssistantDone extends ConductorEventBase { type: 'assistant_done'; status: string }
interface AssistantError extends ConductorEventBase { type: 'assistant_error'; message: string }
interface BusEvent extends ConductorEventBase { type: 'bus_event'; event: { type?: string; message?: unknown } }
interface SessionStarted extends ConductorEventBase { type: 'session_started'; sessionId: string }

type AnyEvent =
  | AssistantText
  | UserMessage
  | AssistantToolUse
  | AssistantStarted
  | AssistantDone
  | AssistantError
  | BusEvent
  | SessionStarted;

interface UiMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool' | 'bus' | 'error' | 'system';
  text: string;
  meta?: string;
}

let nextId = 0;
const uid = () => `m-${++nextId}`;

interface AgentRequest {
  reason: string;
  suggestedManifest: unknown;
}

const App: React.FC = () => {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [agentRequest, setAgentRequest] = useState<AgentRequest | undefined>();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; event?: AnyEvent };
      if (data.type !== 'event' || !data.event) return;
      const ev = data.event;
      switch (ev.type) {
        case 'session_started':
          setSessionId(ev.sessionId);
          setMessages((prev) => [
            ...prev,
            { id: uid(), role: 'system', text: `Oturum baslatildi: ${ev.sessionId.slice(0, 8)}` },
          ]);
          break;
        case 'user_message':
          setMessages((prev) => [...prev, { id: uid(), role: 'user', text: ev.text }]);
          break;
        case 'assistant_started':
          setMessages((prev) => [
            ...prev,
            {
              id: uid(),
              role: 'system',
              text: `Conductor calisiyor`,
              meta: `agent=${ev.agentId.slice(0, 10)}, run=${ev.runId.slice(0, 10)}`,
            },
          ]);
          break;
        case 'assistant_text':
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant') {
              const updated = [...prev];
              updated[updated.length - 1] = { ...last, text: last.text + ev.text };
              return updated;
            }
            return [...prev, { id: uid(), role: 'assistant', text: ev.text }];
          });
          break;
        case 'assistant_tool_use':
          setMessages((prev) => [
            ...prev,
            {
              id: uid(),
              role: 'tool',
              text: `${ev.name}(${shortJson(ev.input)})`,
            },
          ]);
          break;
        case 'assistant_done':
          setSending(false);
          setMessages((prev) => [
            ...prev,
            { id: uid(), role: 'system', text: `tamamlandi: ${ev.status}` },
          ]);
          break;
        case 'assistant_error':
          setSending(false);
          setMessages((prev) => [...prev, { id: uid(), role: 'error', text: ev.message }]);
          break;
        case 'bus_event': {
          const inner = ev.event as { type?: string; message?: { kind?: string; reason?: string; suggestedManifest?: unknown } };
          if (inner?.type === 'bus_message' && inner.message && (inner.message as { kind?: string }).kind === 'agent_request') {
            const m = inner.message as { reason?: string; suggestedManifest?: unknown };
            setAgentRequest({
              reason: m.reason ?? '(sebep belirtilmedi)',
              suggestedManifest: m.suggestedManifest ?? null,
            });
          } else if (inner?.type === 'agent_spawned') {
            setMessages((prev) => [
              ...prev,
              {
                id: uid(),
                role: 'bus',
                text: `+ agent spawn: ${(inner as unknown as { agentSlug?: string }).agentSlug ?? '?'} (${(inner as unknown as { role?: string }).role ?? '?'})`,
              },
            ]);
          } else if (inner?.type === 'progress') {
            const p = inner as unknown as { sessionAgentId?: string; status?: string; percent?: number | null };
            setMessages((prev) => [
              ...prev,
              {
                id: uid(),
                role: 'bus',
                text: `${p.sessionAgentId?.slice(0, 8) ?? '?'}: ${p.status ?? ''} ${
                  p.percent != null ? `(${p.percent}%)` : ''
                }`,
              },
            ]);
          } else if (inner?.type === 'bus_message') {
            const m = inner.message as { from?: string; to?: string; kind?: string; body?: unknown };
            setMessages((prev) => [
              ...prev,
              {
                id: uid(),
                role: 'bus',
                text: `${m?.from ?? '?'} -> ${m?.to ?? '?'} [${m?.kind ?? '?'}] ${shortJson(m?.body)}`,
              },
            ]);
          }
          break;
        }
        default:
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const send = () => {
    if (!input.trim() || sending) return;
    setSending(true);
    vscode.postMessage({ type: 'send', text: input });
    setInput('');
  };

  const cancel = () => {
    vscode.postMessage({ type: 'cancel' });
    setSending(false);
  };

  return (
    <div className="layout">
      <div className="toolbar">
        <button onClick={() => vscode.postMessage({ type: 'startSession' })}>
          Yeni Oturum
        </button>
        <button className="ghost" onClick={() => vscode.postMessage({ type: 'login' })}>
          Giris
        </button>
        <div className="grow" />
        <span style={{ fontSize: 11, opacity: 0.7 }}>
          {sessionId ? `oturum: ${sessionId.slice(0, 8)}` : 'oturum yok'}
        </span>
      </div>
      <div className="messages" ref={scrollRef}>
        {messages.length === 0 && (
          <div style={{ opacity: 0.6, fontSize: 12 }}>
            Bir gorev yazin (or: "Yeni bir REST API + frontend sayfasi yap").
            Conductor planlama yapip uygun agentlari otomatik spawn edecek.
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            <div className="role">{m.role}{m.meta ? ` - ${m.meta}` : ''}</div>
            {m.text}
          </div>
        ))}
      </div>
      <div className="composer">
        <textarea
          value={input}
          placeholder={sending ? 'Conductor calisiyor... yeni gorev icin bekleyin veya Iptal' : 'Gorevinizi yazin... (Enter = gonder, Shift+Enter = yeni satir)'}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        {sending ? (
          <button className="cancel" onClick={cancel} title="Calisan run'i iptal et">
            Iptal
          </button>
        ) : (
          <button onClick={send} disabled={!input.trim()}>
            Gonder
          </button>
        )}
      </div>
      {agentRequest && (
        <div className="modal" onClick={() => setAgentRequest(undefined)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>Yeni Agent Onerisi</h3>
            <p>Conductor mevcut agentlardan uygun bulamadi.</p>
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>{agentRequest.reason}</p>
            {agentRequest.suggestedManifest != null && (
              <pre style={{ maxHeight: 200, overflow: 'auto', fontSize: 11 }}>
                {JSON.stringify(agentRequest.suggestedManifest, null, 2)}
              </pre>
            )}
            <div className="actions">
              <button className="ghost" onClick={() => setAgentRequest(undefined)}>
                Iptal
              </button>
              <button
                onClick={() => {
                  vscode.postMessage({
                    type: 'approveNewAgent',
                    reason: agentRequest.reason,
                  });
                  setAgentRequest(undefined);
                }}
              >
                Marketplace'e Git
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function shortJson(v: unknown): string {
  try {
    const s = JSON.stringify(v);
    return s.length > 120 ? s.slice(0, 120) + '...' : s;
  } catch {
    return String(v);
  }
}

createRoot(document.getElementById('root')!).render(<App />);
