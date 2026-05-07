import * as vscode from 'vscode';

export interface ExtensionContextStore {
  getAppToken(): string | undefined;
  setAppToken(token: string | undefined): Promise<void>;
  getCursorApiKey(): Promise<string | undefined>;
  setCursorApiKey(key: string | undefined): Promise<void>;
  getCurrentSessionId(): string | undefined;
  setCurrentSessionId(id: string | undefined): void;
}

export function getStore(ctx: vscode.ExtensionContext): ExtensionContextStore {
  let inMemorySessionId: string | undefined;
  return {
    getAppToken: () => ctx.globalState.get<string>('orkestra.appToken') ?? undefined,
    setAppToken: async (token) => {
      await ctx.globalState.update('orkestra.appToken', token);
    },
    getCursorApiKey: async () => {
      const fromConfig = vscode.workspace
        .getConfiguration('orkestra')
        .get<string>('cursorApiKey');
      if (fromConfig && fromConfig.length > 0) return fromConfig;
      return await ctx.secrets.get('orkestra.cursorApiKey');
    },
    setCursorApiKey: async (key) => {
      if (key === undefined) {
        await ctx.secrets.delete('orkestra.cursorApiKey');
      } else {
        await ctx.secrets.store('orkestra.cursorApiKey', key);
      }
    },
    getCurrentSessionId: () => inMemorySessionId,
    setCurrentSessionId: (id) => {
      inMemorySessionId = id;
    },
  };
}
