import type { FastifyInstance } from 'fastify';
import type { WebSocket } from '@fastify/websocket';

import { type WsServerEvent } from '@orkestra/shared/api';
import { OrkestraError } from '@orkestra/shared/errors';

import { type AppJwtPayload } from './auth.js';
import { getPrisma } from './db.js';

/**
 * Per-session WebSocket fan-out. Extension her session icin /ws/sessions/:id'e
 * baglanir; backend buradan agent_spawned, bus_message, progress, error gibi
 * eventleri push eder.
 *
 * Bus MCP server bir mesaj kaydederken publishWsEvent('bus_message') tetikler.
 */

const sessionSockets = new Map<string, Set<WebSocket>>();

export function publishWsEvent(sessionId: string, event: WsServerEvent): void {
  const set = sessionSockets.get(sessionId);
  if (!set || set.size === 0) return;
  const payload = JSON.stringify(event);
  for (const ws of set) {
    try {
      ws.send(payload);
    } catch {
      // ignore individual socket errors; cleanup on close handler
    }
  }
}

export function registerWsRoutes(app: FastifyInstance): void {
  app.get(
    '/ws/sessions/:id',
    {
      websocket: true,
      preHandler: async (req, _reply) => {
        // Browser/extension WS client'lari Authorization header kullanamayabilir,
        // o yuzden ?token=... query param de kabul ediyoruz.
        const q = req.query as { token?: string } | undefined;
        if (q?.token && !req.headers.authorization) {
          (req.headers as { authorization?: string }).authorization = `Bearer ${q.token}`;
        }
        await app.requireAppAuth(req, _reply);
      },
    },
    async (socket, req) => {
      const { id } = req.params as { id: string };
      const user = req.appUser as AppJwtPayload | undefined;
      const prisma = getPrisma();
      const session = await prisma.session.findUnique({ where: { id } });
      if (!session || session.userId !== user?.sub) {
        socket.send(
          JSON.stringify({
            type: 'error',
            message: 'oturum bulunamadi',
          } satisfies WsServerEvent),
        );
        socket.close(1008);
        throw new OrkestraError('NOT_FOUND', 'oturum bulunamadi');
      }

      const set = sessionSockets.get(id) ?? new Set<WebSocket>();
      set.add(socket);
      sessionSockets.set(id, set);

      socket.on('close', () => {
        const s = sessionSockets.get(id);
        if (s) {
          s.delete(socket);
          if (s.size === 0) sessionSockets.delete(id);
        }
      });

      socket.send(
        JSON.stringify({
          type: 'agent_status',
          sessionAgentId: '00000000-0000-0000-0000-000000000000',
          status: 'connected',
        } satisfies WsServerEvent),
      );
    },
  );
}
