/**
 * Conductor (extension-local) MCP server. Cursor SDK ile spawn edilen
 * local conductor agent bu MCP'ye baglanir ve marketplace araclarina
 * (search_agents, spawn_agent, request_new_agent) erisir.
 *
 * Kurulum: stdio MCP server. Extension Cursor SDK Agent.create cagrisinda
 * mcpServers'a stdio command olarak gecer. Bu dosyayi standalone Node script
 * olarak da calistirilabilir hale getiriyoruz - extension activate sirasinda
 * dist/conductor-mcp-server.js'yi spawn etmek yerine inline pattern de
 * destekleniyor (Cursor SDK transport: 'inline' destekledigi sürece).
 *
 * Pratik: Cursor SDK local mcpServers stdio kabul ettigi icin extension
 * dist klasorunde bir conductor-mcp-server.cjs uretip onu calistirir.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import {
  RequestNewAgentArgsSchema,
  SearchAgentsArgsSchema,
  SpawnAgentArgsSchema,
} from '@orkestra/shared';

/**
 * Bu fonksiyon ana extension process'inde DEĞİL, Cursor SDK'nin spawn ettiği
 * bagimsiz Node child process'inde calistirilacak. Process env'de:
 *   ORKESTRA_BACKEND_URL, ORKESTRA_APP_TOKEN, ORKESTRA_SESSION_ID, ORKESTRA_REPOS_JSON
 * bekleriz.
 */
async function main(): Promise<void> {
  const backendUrl = process.env['ORKESTRA_BACKEND_URL'];
  const appToken = process.env['ORKESTRA_APP_TOKEN'];
  const sessionId = process.env['ORKESTRA_SESSION_ID'];
  const reposJson = process.env['ORKESTRA_REPOS_JSON'];

  if (!backendUrl || !appToken || !sessionId || !reposJson) {
    process.stderr.write('conductor-mcp: missing env (BACKEND_URL/APP_TOKEN/SESSION_ID/REPOS)\n');
    process.exit(2);
  }
  const repos = JSON.parse(reposJson) as Array<{ url: string; ref?: string }>;

  const server = new Server(
    { name: 'orkestra-conductor', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  const headers = (): Record<string, string> => ({
    'content-type': 'application/json',
    authorization: `Bearer ${appToken}`,
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'search_agents',
        description:
          'Marketplace\'te onayli agentlari ara. Query/capability/tag filtreleri.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            capabilities: { type: 'array', items: { type: 'string' } },
            limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
          },
        },
      },
      {
        name: 'spawn_agent',
        description:
          'Marketplace\'ten secilen agenti Cursor cloud agent olarak baslat. Backend orchestra-bus token enjekte eder.',
        inputSchema: {
          type: 'object',
          properties: {
            agentVersionId: { type: 'string', format: 'uuid' },
            role: { type: 'string' },
            taskBrief: { type: 'string' },
            repos: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  url: { type: 'string', format: 'uri' },
                  ref: { type: 'string' },
                },
                required: ['url'],
              },
            },
          },
          required: ['agentVersionId', 'role', 'taskBrief'],
        },
      },
      {
        name: 'request_new_agent',
        description:
          'Eksik bir capability tespit ettiginde kullaniciya yeni agent yayinlama teklifi sun. UI extension panelinde modal acar.',
        inputSchema: {
          type: 'object',
          properties: {
            reason: { type: 'string' },
            suggestedManifest: { type: 'object' },
          },
          required: ['reason'],
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args } = req.params;

    if (name === 'search_agents') {
      const a = SearchAgentsArgsSchema.parse(args ?? {});
      const params = new URLSearchParams();
      if (a.query) params.set('q', a.query);
      if (a.capabilities && a.capabilities.length > 0) {
        params.set('capability', a.capabilities[0]!);
      }
      params.set('limit', String(a.limit));
      const res = await fetch(`${backendUrl}/agents?${params}`, { headers: headers() });
      if (!res.ok) throw new Error(`search_agents HTTP ${res.status}`);
      const json = await res.json();
      return {
        content: [{ type: 'text', text: JSON.stringify(json) }],
        structuredContent: json,
      };
    }

    if (name === 'spawn_agent') {
      const a = SpawnAgentArgsSchema.parse({
        ...(args as object),
        repos: (args as { repos?: unknown }).repos ?? repos,
      });
      const res = await fetch(`${backendUrl}/sessions/${sessionId}/spawn`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          agentVersionId: a.agentVersionId,
          role: a.role,
          taskBrief: a.taskBrief,
          repos: a.repos,
        }),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`spawn_agent HTTP ${res.status}: ${txt}`);
      }
      const json = await res.json();
      return {
        content: [{ type: 'text', text: JSON.stringify(json) }],
        structuredContent: json,
      };
    }

    if (name === 'request_new_agent') {
      const a = RequestNewAgentArgsSchema.parse(args ?? {});
      // Bu cagri backend'e bir 'agent_request' event'i pushlar; extension UI
      // event'i WS uzerinden alip kullaniciya modal gosterir.
      const res = await fetch(`${backendUrl}/sessions/${sessionId}/agent-request`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(a),
      });
      // Endpoint daha implement edilmediyse fallback: stdout'a JSON bas
      if (!res.ok) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: false,
                hint: 'request_new_agent backend endpoint cevap vermedi; conductor planini manuel sun.',
                reason: a.reason,
              }),
            },
          ],
        };
      }
      const json = await res.json();
      return {
        content: [{ type: 'text', text: JSON.stringify(json) }],
        structuredContent: json,
      };
    }

    throw new Error(`bilinmeyen tool: ${name}`);
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((e) => {
  process.stderr.write(`conductor-mcp fatal: ${e instanceof Error ? e.stack : String(e)}\n`);
  process.exit(1);
});
