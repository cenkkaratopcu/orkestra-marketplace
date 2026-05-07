import * as fs from 'node:fs';
import * as path from 'node:path';

import * as vscode from 'vscode';

interface ManifestEntry {
  file: string;
  name?: string;
  src?: string;
  isEntry?: boolean;
  imports?: string[];
  css?: string[];
}

interface ViteManifest {
  [key: string]: ManifestEntry;
}

/**
 * Vite manifest.json'i parse edip extension webview HTML'ini olusturur.
 * Asset isimleri Vite tarafindan dinamik atanabildigi icin manifest'ten okumak
 * dogru yontem.
 */
export function buildWebviewHtml(args: {
  ctx: vscode.ExtensionContext;
  webview: vscode.Webview;
  entryHtml: 'index-chat.html' | 'index-marketplace.html' | 'index-dashboard.html';
  title: string;
}): string {
  const dist = path.join(args.ctx.extensionPath, 'webview', 'dist');
  const manifestPath = path.join(dist, 'manifest.json');
  let manifest: ViteManifest;
  try {
    const text = fs.readFileSync(manifestPath, 'utf8');
    manifest = JSON.parse(text);
  } catch (e) {
    return errorHtml(`Webview manifest okunamadi: ${e instanceof Error ? e.message : String(e)}`);
  }

  const entry = manifest[args.entryHtml];
  if (!entry) return errorHtml(`manifest entry yok: ${args.entryHtml}`);

  const cssFiles = new Set<string>();
  const collectCss = (key: string) => {
    const e = manifest[key];
    if (!e) return;
    e.css?.forEach((c) => cssFiles.add(c));
    e.imports?.forEach((imp) => collectCss(imp));
  };
  collectCss(args.entryHtml);

  const scriptUri = args.webview.asWebviewUri(
    vscode.Uri.file(path.join(dist, entry.file)),
  );

  const cssLinks = [...cssFiles]
    .map((rel) => {
      const u = args.webview.asWebviewUri(vscode.Uri.file(path.join(dist, rel)));
      return `<link rel="stylesheet" href="${u}" />`;
    })
    .join('\n  ');

  const csp = [
    `default-src 'none'`,
    `style-src ${args.webview.cspSource} 'unsafe-inline'`,
    `script-src ${args.webview.cspSource}`,
    `connect-src ${args.webview.cspSource} https: http: ws: wss:`,
    `img-src ${args.webview.cspSource} data:`,
    `font-src ${args.webview.cspSource}`,
  ].join('; ');

  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  ${cssLinks}
  <title>${args.title}</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="${scriptUri}"></script>
</body>
</html>`;
}

function errorHtml(msg: string): string {
  return `<!doctype html><html><body><pre style="color:#f48771">${msg}</pre><p>Webview build edildi mi? <code>pnpm --filter orkestra-marketplace-vscode run build:webview</code></p></body></html>`;
}
