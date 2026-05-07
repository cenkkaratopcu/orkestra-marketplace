import type { FastifyPluginAsync } from 'fastify';

import { OrkestraError } from '@orkestra/shared/errors';

import { type BusJwtPayload } from '../auth.js';
import {
  BUS_TOOL_DESCRIPTORS,
  toolBroadcast,
  toolDelegateSubtask,
  toolListActiveAgents,
  toolRequestResponse,
  toolReportProgress,
  toolSendToAgent,
  toolWaitForMessage,
  type BusContext,
} from '../busTools.js';

/**
 * MCP-compliant HTTP endpoint. Cursor cloud agent'lari Bearer <bus_token> ile
 * baglanir. JSON-RPC 2.0 mesajlari handle ederiz:
 *  - initialize
 *  - tools/list
 *  - tools/call
 *
 * Streamable HTTP transport (Cursor SDK'sin destekledigi mode):
 * Bizim implementasyon basitletilmis: tek POST -> tek response (no SSE).
 * Stream'i sonradan eklenebilir (server-sent events ile).
 */

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const TOOL_HANDLERS: Record<
  string,
  (ctx: BusContext, args: unknown) => Promise<unknown>
> = {
  send_to_agent: toolSendToAgent,
  request_response: toolRequestResponse,
  wait_for_message: toolWaitForMessage,
  delegate_subtask: toolDelegateSubtask,
  broadcast_to_session: toolBroadcast,
  list_active_agents: (ctx) => toolListActiveAgents(ctx),
  report_progress: toolReportProgress,
};

export const busMcpRoutes: FastifyPluginAsync = async (app) => {
  app.post('/mcp/bus', { preHandler: app.requireBusAuth }, async (req, reply) => {
    const agent = req.busAgent as BusJwtPayload | undefined;
    if (!agent) {
      throw new OrkestraError('BUS_UNAUTHORIZED', 'bus token gerekli');
    }
    const ctx: BusContext = { agent };

    const body = req.body as JsonRpcRequest | JsonRpcRequest[];
    const requests = Array.isArray(body) ? body : [body];

    const responses: JsonRpcResponse[] = [];
    for (const r of requests) {
      const id = r.id ?? null;
      try {
        const result = await handleRpc(r, ctx);
        responses.push({ jsonrpc: '2.0', id, result });
      } catch (e) {
        const err = toJsonRpcError(e);
        responses.push({ jsonrpc: '2.0', id, error: err });
      }
    }

    reply.header('content-type', 'application/json');
    return Array.isArray(body) ? responses : responses[0];
  });

  // Healthcheck (no auth)
  app.get('/mcp/bus/health', async () => ({ ok: true, name: 'orchestra-bus' }));
};

async function handleRpc(r: JsonRpcRequest, ctx: BusContext): Promise<unknown> {
  switch (r.method) {
    case 'initialize':
      return {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'orchestra-bus', version: '0.1.0' },
      };
    case 'tools/list':
      return { tools: BUS_TOOL_DESCRIPTORS };
    case 'tools/call': {
      const params = r.params as
        | { name?: string; arguments?: unknown }
        | undefined;
      const name = params?.name ?? '';
      const handler = TOOL_HANDLERS[name];
      if (!handler) {
        throw new OrkestraError('NOT_FOUND', `tool yok: ${name}`);
      }
      const result = await handler(ctx, params?.arguments ?? {});
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result),
          },
        ],
        structuredContent: result,
      };
    }
    case 'ping':
      return {};
    default:
      throw new OrkestraError('VALIDATION_ERROR', `bilinmeyen method: ${r.method}`);
  }
}

function toJsonRpcError(e: unknown): { code: number; message: string; data?: unknown } {
  if (e instanceof OrkestraError) {
    const code = mapStatusToRpcCode(e.statusCode);
    return { code, message: e.message, data: { code: e.code, retryable: e.retryable } };
  }
  return {
    code: -32603,
    message: e instanceof Error ? e.message : String(e),
  };
}

function mapStatusToRpcCode(status: number): number {
  if (status === 401 || status === 403) return -32001;
  if (status === 404) return -32004;
  if (status === 504) return -32008;
  if (status === 400) return -32602;
  return -32603;
}
