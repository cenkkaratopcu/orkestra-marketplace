import * as path from 'node:path';

import * as vscode from 'vscode';

import { safeParseAgentManifest } from '@orkestra/shared';

import type { ApiClient } from './apiClient.js';
import { buildWebviewHtml } from './webviewManifest.js';

export class MarketplaceViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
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

    view.webview.onDidReceiveMessage(async (msg: MarketplaceInbound) => {
      switch (msg.type) {
        case 'list': {
          try {
            const r = await this.api.get('/agents', {
              q: msg.q,
              capability: msg.capability,
              limit: 50,
            });
            void view.webview.postMessage({ type: 'list', data: r });
          } catch (e) {
            void view.webview.postMessage({
              type: 'error',
              message: e instanceof Error ? e.message : String(e),
            });
          }
          break;
        }
        case 'detail': {
          try {
            const r = await this.api.get(`/agents/${msg.id}`);
            void view.webview.postMessage({ type: 'detail', data: r });
          } catch (e) {
            void view.webview.postMessage({
              type: 'error',
              message: e instanceof Error ? e.message : String(e),
            });
          }
          break;
        }
        case 'validateManifest': {
          const r = safeParseAgentManifest(msg.yaml);
          void view.webview.postMessage({ type: 'validateResult', result: r });
          break;
        }
        case 'publish': {
          const validation = safeParseAgentManifest(msg.yaml);
          if (!validation.ok) {
            void view.webview.postMessage({
              type: 'error',
              message: `manifest gecersiz: ${validation.message}`,
            });
            return;
          }
          try {
            const r = await this.api.post('/agents', { manifestYaml: msg.yaml });
            void view.webview.postMessage({ type: 'publishOk', data: r });
            vscode.window.showInformationMessage(
              `Orkestra: agent yayinlandi (status=${r.status}). Admin onayi bekliyor.`,
            );
          } catch (e) {
            void view.webview.postMessage({
              type: 'error',
              message: e instanceof Error ? e.message : String(e),
            });
          }
          break;
        }
      }
    });
  }

  private renderHtml(webview: vscode.Webview): string {
    return buildWebviewHtml({
      ctx: this.ctx,
      webview,
      entryHtml: 'index-marketplace.html',
      title: 'Orkestra Marketplace',
    });
  }
}

export type MarketplaceInbound =
  | { type: 'list'; q?: string; capability?: string }
  | { type: 'detail'; id: string }
  | { type: 'validateManifest'; yaml: string }
  | { type: 'publish'; yaml: string };
