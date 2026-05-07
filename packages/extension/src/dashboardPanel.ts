import * as vscode from 'vscode';

import type { ApiClient } from './apiClient.js';
import type { Orchestrator } from './orchestrator.js';
import type { ExtensionContextStore } from './store.js';
import { buildWebviewHtml } from './webviewManifest.js';

/**
 * "Orkestra Sefi" command palette'ten cagrildiginda acilan dashboard webview
 * panel'i. Tek bir instance: tekrar acildiginda mevcut panel'e focus olur.
 */
export class DashboardPanel {
  private static currentPanel: DashboardPanel | undefined;

  static createOrShow(deps: DashboardDeps): DashboardPanel {
    const column = vscode.ViewColumn.Active;
    if (DashboardPanel.currentPanel) {
      DashboardPanel.currentPanel.panel.reveal(column);
      void DashboardPanel.currentPanel.refresh();
      return DashboardPanel.currentPanel;
    }
    const panel = vscode.window.createWebviewPanel(
      'orkestra.dashboard',
      'Orkestra Sefi',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(deps.ctx.extensionUri, 'webview', 'dist'),
        ],
      },
    );
    DashboardPanel.currentPanel = new DashboardPanel(panel, deps);
    return DashboardPanel.currentPanel;
  }

  private readonly disposables: vscode.Disposable[] = [];
  private refreshTimer: NodeJS.Timeout | undefined;

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly deps: DashboardDeps,
  ) {
    panel.webview.html = buildWebviewHtml({
      ctx: deps.ctx,
      webview: panel.webview,
      entryHtml: 'index-dashboard.html',
      title: 'Orkestra Sefi',
    });

    panel.onDidDispose(() => this.dispose(), null, this.disposables);

    panel.webview.onDidReceiveMessage(
      (msg) => this.handleMessage(msg as DashboardClientMessage),
      undefined,
      this.disposables,
    );

    // Periyodik tazeleme (panel acikken arka planda data goncelle).
    this.refreshTimer = setInterval(() => {
      if (panel.visible) void this.refresh();
    }, 8000);
  }

  private dispose(): void {
    DashboardPanel.currentPanel = undefined;
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    while (this.disposables.length) {
      const d = this.disposables.pop();
      try {
        d?.dispose();
      } catch {
        // ignore
      }
    }
  }

  private post(msg: DashboardServerMessage): void {
    void this.panel.webview.postMessage(msg);
  }

  private async handleMessage(msg: DashboardClientMessage): Promise<void> {
    try {
      switch (msg.type) {
        case 'refresh':
          await this.refresh();
          break;
        case 'startSession':
          await vscode.commands.executeCommand('orkestra.start');
          await this.refresh();
          break;
        case 'openMarketplace':
          await vscode.commands.executeCommand('workbench.view.extension.orkestra');
          await vscode.commands.executeCommand('orkestra.marketplace.focus');
          break;
        case 'openChat':
          await vscode.commands.executeCommand('workbench.view.extension.orkestra');
          await vscode.commands.executeCommand('orkestra.chat.focus');
          break;
        case 'publishAgent':
          await vscode.commands.executeCommand('orkestra.publishAgent');
          break;
        case 'login':
          await vscode.commands.executeCommand('orkestra.login');
          await this.refresh();
          break;
        case 'searchMarketplace':
          await this.loadMarketplace(msg.q);
          break;
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.deps.log.error(`dashboard handler error: ${message}`);
      this.post({ type: 'error', message });
    }
  }

  async refresh(): Promise<void> {
    if (!this.deps.store.getAppToken()) {
      this.post({ type: 'needsLogin' });
      return;
    }
    try {
      const [me, stats, sessions, agents, market] = await Promise.all([
        this.deps.api.get('/auth/me'),
        this.deps.api.get('/me/stats'),
        this.deps.api.get('/me/sessions?limit=20'),
        this.deps.api.get('/me/agents'),
        this.deps.api.get('/agents?status=approved&limit=100'),
      ]);
      this.post({ type: 'me', data: me });
      this.post({ type: 'stats', data: stats });
      this.post({ type: 'mySessions', data: sessions });
      this.post({ type: 'myAgents', data: agents });
      this.post({ type: 'marketplace', data: market });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/HTTP 401|AUTH_REQUIRED/i.test(message)) {
        this.post({ type: 'needsLogin' });
        return;
      }
      this.deps.log.error(`dashboard refresh error: ${message}`);
      this.post({ type: 'error', message });
    }
  }

  private async loadMarketplace(q?: string): Promise<void> {
    try {
      const path = q
        ? `/agents?status=approved&q=${encodeURIComponent(q)}&limit=100`
        : '/agents?status=approved&limit=100';
      const market = await this.deps.api.get(path);
      this.post({ type: 'marketplace', data: market });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.post({ type: 'error', message });
    }
  }
}

export interface DashboardDeps {
  ctx: vscode.ExtensionContext;
  api: ApiClient;
  store: ExtensionContextStore;
  orchestrator: Orchestrator;
  log: vscode.LogOutputChannel;
}

type DashboardClientMessage =
  | { type: 'refresh' }
  | { type: 'startSession' }
  | { type: 'openMarketplace' }
  | { type: 'openChat'; sessionId?: string }
  | { type: 'publishAgent' }
  | { type: 'login' }
  | { type: 'searchMarketplace'; q?: string };

type DashboardServerMessage =
  | { type: 'me'; data: unknown }
  | { type: 'stats'; data: unknown }
  | { type: 'mySessions'; data: unknown }
  | { type: 'myAgents'; data: unknown }
  | { type: 'marketplace'; data: unknown }
  | { type: 'needsLogin' }
  | { type: 'error'; message: string };
