import * as path from 'node:path';

import * as vscode from 'vscode';

import type { ApiClient } from './apiClient.js';
import type { Orchestrator } from './orchestrator.js';
import { buildWebviewHtml } from './webviewManifest.js';

export class ChatViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined = undefined;
  private unsubscribe: (() => void) | undefined = undefined;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly orchestrator: Orchestrator,
    private readonly api: ApiClient,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.file(path.join(this.ctx.extensionPath, 'webview', 'dist')),
      ],
    };
    view.webview.html = this.renderHtml(view.webview);
    this.unsubscribe?.();
    this.unsubscribe = this.orchestrator.onEvent((e) => {
      void view.webview.postMessage({ type: 'event', event: e });
    });

    view.webview.onDidReceiveMessage(async (msg: ChatInbound) => {
      switch (msg.type) {
        case 'send':
          await this.orchestrator.sendUserMessage(msg.text);
          break;
        case 'cancel':
          await this.orchestrator.cancelActiveRun();
          break;
        case 'startSession':
          await this.orchestrator.startSession();
          break;
        case 'login':
          await vscode.commands.executeCommand('orkestra.login');
          break;
        case 'searchAgents': {
          try {
            const r = await this.api.get('/agents', { q: msg.query, limit: 20 });
            void view.webview.postMessage({ type: 'searchResults', results: r });
          } catch (e) {
            void view.webview.postMessage({
              type: 'searchError',
              message: e instanceof Error ? e.message : String(e),
            });
          }
          break;
        }
        case 'approveNewAgent': {
          // Kullanici 'request_new_agent' modalini onayladi -> publish wizard ac
          await vscode.commands.executeCommand('workbench.view.extension.orkestra');
          void view.webview.postMessage({
            type: 'event',
            event: { type: 'assistant_text', text: '> Marketplace > Yeni Agent Yayinla sekmesini acin.' },
          });
          break;
        }
      }
    });

    view.onDidDispose(() => {
      this.unsubscribe?.();
      this.unsubscribe = undefined;
    });
  }

  private renderHtml(webview: vscode.Webview): string {
    return buildWebviewHtml({
      ctx: this.ctx,
      webview,
      entryHtml: 'index-chat.html',
      title: 'Orkestra Chat',
    });
  }
}

export type ChatInbound =
  | { type: 'send'; text: string }
  | { type: 'cancel' }
  | { type: 'startSession' }
  | { type: 'login' }
  | { type: 'searchAgents'; query: string }
  | { type: 'approveNewAgent'; reason: string };
