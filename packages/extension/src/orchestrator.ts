import * as path from 'node:path';

import * as vscode from 'vscode';

import type { SDKAgent } from '@cursor/sdk';
import type { CreateSessionResponse } from '@orkestra/shared';

import type { ApiClient } from './apiClient.js';
import type { ExtensionContextStore } from './store.js';

const CONDUCTOR_SYSTEM_PROMPT = `Sen Orkestra Sefisin (Conductor). Gorevin: kullanicinin
istegini analiz et, bagimli alt-gorevlere ayir, ve her alt-gorev icin
marketplace'ten uygun agentlari otomatik spawn ederek isi tamamlat.

CALISMA ADIMLARI:
1) Plan: kullanicinin istegini somut alt-gorevlere ayir. Her alt-gorev icin
   gereken capability listesini (or: ['node.js','postgres'], ['react','css'])
   belirle. Bagimli alt-gorevleri sirayla, bagimsizlari paralel calistir.
2) Discover: search_agents(capabilities=...) tool'u ile her alt-gorev icin
   uygun agentlari bul. Birden fazla aday varsa en yuksek match'li ve son
   guncellenmis olani sec.
3) Eksik capability: marketplace'te uygun agent yoksa request_new_agent tool'u
   ile kullaniciya yeni agent yayinlama teklifi sun. Reason'da neden gerektigini
   ve ornek manifest taslagini ver.
4) Spawn: spawn_agent(agentVersionId, role='backend-worker', taskBrief=...)
   ile cloud worker'lari baslat. Bagimsiz alt-gorevleri tek bir mesajda paralel
   spawn et (her tool_use ayri agent acar, paralel calisirlar).
5) Inter-agent koordinasyon: spawn ettigin worker'lar orchestra-bus uzerinden
   birbiriyle konusabilir. Sen ihtiyac duydugunda:
   - request_response(targetAgentId=..., payload=..., timeoutMs=...): blocking
     soru sor, yaniti bekle.
   - delegate_subtask: alt-gorev sozlesmesi olarak baska agent'a gonder.
   - send_to_agent: fire-and-forget event.
   - list_active_agents: o anki state'i sorgula.
6) Progress: list_active_agents ile durumu izle. report_progress sirasinda
   gelen mesajlari ozetleyerek kullaniciya yansit.
7) Hata: bir worker error donerse, retryable ise tekrar dene; degilse
   kullaniciya rapor ver, alternatif agent ara.
8) Bitis: tum worker'lar finished olunca artifact'leri ve ozeti sun.

ONEMLI: spawn_agent'a verecegin repos cwd'deki git origin'den otomatik
detect edildi; aksi belirtilmedikce bunu kullan. Yeni spawn icin role
parametresini agent'in islevine uygun yaz (or: 'backend-worker',
'test-engineer', 'reviewer').`;

export interface OrchestratorOptions {
  api: ApiClient;
  store: ExtensionContextStore;
  log: vscode.LogOutputChannel;
}

export class Orchestrator {
  private agent: SDKAgent | undefined = undefined;
  private currentSession: CreateSessionResponse | undefined = undefined;
  private ws: WebSocket | undefined = undefined;
  private streamSubscribers = new Set<(chunk: ConductorEvent) => void>();
  private systemPrimed = false;

  constructor(private readonly opts: OrchestratorOptions) {}

  onEvent(cb: (e: ConductorEvent) => void): () => void {
    this.streamSubscribers.add(cb);
    return () => this.streamSubscribers.delete(cb);
  }

  private emit(e: ConductorEvent): void {
    for (const cb of this.streamSubscribers) {
      try {
        cb(e);
      } catch (err) {
        this.opts.log.error(`subscriber error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /**
   * Yeni bir orkestra oturumu baslat. Backend'de session row'u acar, ardindan
   * Cursor SDK Agent.create({local}) ile conductor agentini ayaga kaldirir.
   */
  async startSession(): Promise<void> {
    if (this.agent) {
      vscode.window.showInformationMessage('Orkestra: bir oturum zaten aktif.');
      return;
    }

    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!cwd) {
      vscode.window.showErrorMessage(
        'Orkestra: bir klasor acin. Conductor calismak icin bir cwd bekler.',
      );
      return;
    }

    const cursorApiKey = await this.opts.store.getCursorApiKey();
    if (!cursorApiKey) {
      const choice = await vscode.window.showInformationMessage(
        'Orkestra: Cursor API key tanimsiz. Once "Orkestra: Giris Yap" calistirin.',
        'Giris Yap',
      );
      if (choice === 'Giris Yap') {
        await vscode.commands.executeCommand('orkestra.login');
      }
      return;
    }

    const repos = await detectRepos(cwd);

    let session: CreateSessionResponse;
    try {
      session = await this.opts.api.post<CreateSessionResponse>('/sessions', {
        repos,
      });
    } catch (e) {
      vscode.window.showErrorMessage(
        `Orkestra: oturum acilamadi - ${e instanceof Error ? e.message : String(e)}`,
      );
      return;
    }
    this.currentSession = session;
    this.opts.store.setCurrentSessionId(session.sessionId);

    this.openWs(session.sessionId);

    // Conductor MCP server'i bagimsiz Node child process olarak spawn ediyoruz.
    // Path: dist/conductorMcp.js (build sirasinda olusur)
    const conductorMcpPath = path.join(__dirname, 'conductorMcp.js');

    try {
      const sdk = await import('@cursor/sdk');
      this.agent = await sdk.Agent.create({
        apiKey: cursorApiKey,
        model: { id: 'composer-2' },
        local: {
          cwd,
          settingSources: [],
        },
        mcpServers: {
          'orkestra-conductor': {
            type: 'stdio',
            command: 'node',
            args: [conductorMcpPath],
            env: {
              ORKESTRA_BACKEND_URL: this.backendUrl(),
              ORKESTRA_APP_TOKEN: this.opts.store.getAppToken() ?? '',
              ORKESTRA_SESSION_ID: session.sessionId,
              ORKESTRA_REPOS_JSON: JSON.stringify(repos),
            },
          },
          'orchestra-bus': {
            type: 'http',
            url: session.busUrl,
            headers: { Authorization: `Bearer ${session.conductorBusToken}` },
          },
        },
      });

      this.opts.log.info(`conductor agent created: ${this.agent.agentId}`);
      this.emit({ type: 'session_started', sessionId: session.sessionId });

      // SDK'da systemMessage yok; ilk mesaj olarak system prompt + ilk talimat
      // gonderebilmek icin sendUserMessage'da [SYSTEM]/[USER] sablonu kullanilir.
      // Burada CONDUCTOR_SYSTEM_PROMPT'u sakli tut, sendUserMessage'a parametre
      // olarak gec.
      this.systemPrimed = false;
    } catch (e) {
      this.opts.log.error(
        `conductor create failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      vscode.window.showErrorMessage(
        `Orkestra: conductor baslatma hatasi - ${e instanceof Error ? e.message : String(e)}`,
      );
      await this.dispose();
    }
  }

  /**
   * Kullanicidan gelen prompt'u conductor'a yolla, stream'i webview'a forward et.
   */
  async sendUserMessage(text: string): Promise<void> {
    if (!this.agent) {
      await this.startSession();
      if (!this.agent) return;
    }

    let runId = '?';
    try {
      const messageToSend = this.systemPrimed
        ? text
        : `[SYSTEM]\n${CONDUCTOR_SYSTEM_PROMPT}\n\n[USER]\n${text}`;
      this.systemPrimed = true;

      const run = await this.agent.send(messageToSend);
      runId = run.id;
      this.opts.log.info(
        `conductor run started: agentId=${this.agent.agentId}, runId=${runId}`,
      );

      this.emit({ type: 'user_message', text });
      this.emit({
        type: 'assistant_started',
        agentId: this.agent.agentId,
        runId,
      });

      if (run.supports('stream')) {
        for await (const event of run.stream()) {
          if (event.type === 'assistant') {
            for (const block of event.message.content) {
              if (block.type === 'text') {
                this.emit({ type: 'assistant_text', text: block.text });
              } else if (block.type === 'tool_use') {
                this.emit({
                  type: 'assistant_tool_use',
                  name: block.name,
                  input: block.input,
                });
              }
            }
          } else if (event.type === 'tool_call' && event.status === 'completed') {
            this.emit({
              type: 'assistant_tool_use',
              name: event.name,
              input: event.args ?? {},
            });
          }
        }
      }
      const result = await run.wait();
      if (result.status === 'error') {
        this.emit({
          type: 'assistant_error',
          message: 'conductor run hata ile bitti',
        });
      } else {
        this.emit({ type: 'assistant_done', status: result.status });
      }
    } catch (e) {
      // CursorAgentError vs run error ayrimi
      const sdk = await import('@cursor/sdk');
      if (e instanceof sdk.CursorAgentError) {
        this.opts.log.error(
          `conductor startup failed (agentId=${this.agent?.agentId ?? '?'}, runId=${runId}): ${e.message}`,
        );
        this.emit({
          type: 'assistant_error',
          message: `baslatma hatasi: ${e.message} (retryable=${e.isRetryable ?? false})`,
        });
      } else {
        this.opts.log.error(
          `conductor send failed: ${e instanceof Error ? e.message : String(e)}`,
        );
        this.emit({
          type: 'assistant_error',
          message: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }

  private openWs(sessionId: string): void {
    try {
      this.ws = this.opts.api.openSessionWs(sessionId);
      this.ws.addEventListener('message', (msg) => {
        try {
          const e = JSON.parse(msg.data as string);
          this.emit({ type: 'bus_event', event: e });
        } catch {
          // ignore
        }
      });
      this.ws.addEventListener('error', () => {
        this.opts.log.warn('orkestra ws error');
      });
      this.ws.addEventListener('close', () => {
        this.opts.log.info('orkestra ws closed');
        this.ws = undefined;
      });
    } catch (e) {
      this.opts.log.warn(
        `ws open failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  private backendUrl(): string {
    return (
      vscode.workspace.getConfiguration('orkestra').get<string>('backendUrl') ??
      'http://localhost:4000'
    );
  }

  /**
   * Trap: SDK dispose hijyeni. Her durumda calismali.
   */
  async dispose(): Promise<void> {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    if (this.agent) {
      try {
        await this.agent[Symbol.asyncDispose]();
      } catch (e) {
        this.opts.log.warn(
          `conductor dispose error: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      this.agent = undefined;
    }
    this.currentSession = undefined;
    this.opts.store.setCurrentSessionId(undefined);
  }

  getCurrentSessionId(): string | undefined {
    return this.currentSession?.sessionId;
  }
}

export type ConductorEvent =
  | { type: 'session_started'; sessionId: string }
  | { type: 'user_message'; text: string }
  | { type: 'assistant_started'; agentId: string; runId: string }
  | { type: 'assistant_text'; text: string }
  | { type: 'assistant_tool_use'; name: string; input: unknown }
  | { type: 'assistant_done'; status: string }
  | { type: 'assistant_error'; message: string }
  | { type: 'bus_event'; event: unknown };

async function detectRepos(
  cwd: string,
): Promise<Array<{ url: string; ref?: string }>> {
  // Cwd icindeki .git/config'tan origin URL'sini cek; yoksa kullaniciya sor.
  try {
    const fs = await import('node:fs/promises');
    const gitConfig = await fs.readFile(path.join(cwd, '.git', 'config'), 'utf8');
    const m = gitConfig.match(/\[remote "origin"\][\s\S]*?url\s*=\s*(\S+)/);
    if (m && m[1]) {
      return [{ url: m[1] }];
    }
  } catch {
    // ignore
  }
  // Sentinel: cloud spawn yapmayan yerel-only flow icin bos donmek YANLIS olur,
  // ama startSession seviyesinde repos zaten conditional. Burada sahte repo
  // verme; cloud spawn hatayla geri donsun.
  const url = await vscode.window.showInputBox({
    prompt: 'Repo URL (cloud agent spawn icin gerekli)',
    placeHolder: 'https://github.com/owner/repo',
    validateInput: (v) =>
      /^https?:\/\//.test(v) ? null : 'gecerli bir URL girin (http/https)',
  });
  return url ? [{ url }] : [];
}
