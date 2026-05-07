/**
 * VS Code webview <-> extension host bridge.
 */

interface VsCodeWebviewApi<T = unknown> {
  postMessage(msg: T): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare global {
  interface Window {
    acquireVsCodeApi?: <T = unknown>() => VsCodeWebviewApi<T>;
  }
}

export const vscode = (() => {
  if (typeof window !== 'undefined' && typeof window.acquireVsCodeApi === 'function') {
    return window.acquireVsCodeApi();
  }
  return {
    postMessage: (msg: unknown) => console.info('[mock-vscode]', msg),
    getState: () => undefined,
    setState: (_s: unknown) => undefined,
  } satisfies VsCodeWebviewApi;
})();
