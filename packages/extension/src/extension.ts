import * as vscode from 'vscode';

import { Orchestrator } from './orchestrator.js';
import { ApiClient } from './apiClient.js';
import { ChatViewProvider } from './chatView.js';
import { DashboardPanel } from './dashboardPanel.js';
import { LoginFlow } from './loginFlow.js';
import { MarketplaceViewProvider } from './marketplaceView.js';
import { type ExtensionContextStore, getStore } from './store.js';

let orchestrator: Orchestrator | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = vscode.window.createOutputChannel('Orkestra', { log: true });
  log.info('orkestra extension activating...');

  const store = getStore(context);
  const api = new ApiClient(() => readBackendUrl(), () => store.getAppToken());
  const loginFlow = new LoginFlow({
    api,
    store,
    log,
    backendUrl: readBackendUrl,
    // context.extension.id, "publisher.name" formundadir; deeplink redirect
    // bunu kullanmali yoksa URI handler match etmez.
    extensionId: context.extension.id,
  });
  log.info(`extension id: ${context.extension.id}, uriScheme: ${vscode.env.uriScheme}`);

  orchestrator = new Orchestrator({ api, store, log });

  const chatProvider = new ChatViewProvider(context, orchestrator, api);
  const marketProvider = new MarketplaceViewProvider(context, api);

  // Deeplink (cursor://orkestra.orkestra-marketplace/auth?state=...) handler
  context.subscriptions.push(
    vscode.window.registerUriHandler({
      handleUri: (uri) => loginFlow.handleUri(uri),
    }),
  );

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('orkestra.chat', chatProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewViewProvider('orkestra.marketplace', marketProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('orkestra.start', () => orchestrator?.startSession()),
    vscode.commands.registerCommand('orkestra.openDashboard', () => {
      if (!orchestrator) return;
      DashboardPanel.createOrShow({ ctx: context, api, store, orchestrator, log });
    }),
    vscode.commands.registerCommand('orkestra.login', () =>
      cursorLoginFlow(loginFlow, store),
    ),
    vscode.commands.registerCommand('orkestra.loginManual', () =>
      manualLoginFlow(api, store),
    ),
    vscode.commands.registerCommand('orkestra.logout', async () => {
      await store.setAppToken(undefined);
      await store.setCursorApiKey(undefined);
      vscode.window.showInformationMessage('Orkestra: cikis yapildi.');
    }),
    vscode.commands.registerCommand('orkestra.publishAgent', () =>
      vscode.commands.executeCommand('workbench.view.extension.orkestra'),
    ),
    log,
  );

  log.info('orkestra extension activated');
}

export async function deactivate(): Promise<void> {
  if (orchestrator) {
    await orchestrator.dispose().catch((e) => console.warn('orchestrator dispose error', e));
    orchestrator = undefined;
  }
}

function readBackendUrl(): string {
  return (
    vscode.workspace.getConfiguration('orkestra').get<string>('backendUrl') ??
    'http://localhost:4000'
  );
}

/**
 * Tarayici deeplink ile Cursor login. Kullanici Cursor Dashboard'tan key alip
 * tarayicida formu doldurur; deeplink ile geri doner. Tek seferlik.
 */
async function cursorLoginFlow(
  loginFlow: LoginFlow,
  store: ExtensionContextStore,
): Promise<void> {
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Orkestra: Cursor ile baglanti kuruluyor...',
      cancellable: true,
    },
    async (_progress, cancelToken) => {
      cancelToken.onCancellationRequested(() => loginFlow.cancel());
      try {
        const result = await loginFlow.start();
        await store.setAppToken(result.token);
        // Cursor API key'i de local secret storage'a kaydet - local Conductor
        // (Cursor SDK Agent.create({local})) bunu kullanir.
        await store.setCursorApiKey(result.cursorApiKey);
        vscode.window.showInformationMessage(
          `Orkestra: giris basarili (${result.user.email}, rol: ${result.user.role})`,
        );
      } catch (e) {
        if (cancelToken.isCancellationRequested) {
          vscode.window.showInformationMessage('Orkestra: giris iptal edildi.');
          return;
        }
        vscode.window.showErrorMessage(
          `Orkestra: giris hatasi - ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    },
  );
}

/**
 * Fallback: tarayici acmadan, dogrudan input box ile giris (debug / kapali ag).
 */
async function manualLoginFlow(api: ApiClient, store: ExtensionContextStore): Promise<void> {
  const email = await vscode.window.showInputBox({
    prompt: 'Email adresiniz',
    validateInput: (v) => (/.+@.+\..+/.test(v) ? null : 'gecerli email girin'),
  });
  if (!email) return;
  const apiKey = await vscode.window.showInputBox({
    prompt: 'Cursor API key (cursor.com/dashboard/integrations)',
    password: true,
    validateInput: (v) => (v.length >= 20 ? null : 'gecersiz anahtar'),
  });
  if (!apiKey) return;
  try {
    const resp = await api.post('/auth/login', { email, cursorApiKey: apiKey });
    await store.setAppToken(resp.token);
    // Local Conductor SDK calistirmak icin secret storage'a yaz.
    await store.setCursorApiKey(apiKey);
    vscode.window.showInformationMessage(
      `Orkestra: giris basarili (${resp.user.email}, rol: ${resp.user.role})`,
    );
  } catch (e) {
    vscode.window.showErrorMessage(
      `Orkestra: giris hatasi - ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
