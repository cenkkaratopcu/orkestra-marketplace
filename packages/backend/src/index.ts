// .env is loaded by dotenv-cli wrapping the dev/start scripts (-e ../../.env).
// In production, env is provided by the runtime / Docker.

import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

import { OrkestraError } from '@orkestra/shared/errors';

import { attachAuthDecorators } from './auth.js';
import { loadConfig } from './config.js';
import { disconnectPrisma } from './db.js';
import { adminRoutes } from './routes/admin.js';
import { agentRoutes } from './routes/agents.js';
import { authRoutes } from './routes/auth.js';
import { authCliRoutes } from './routes/authCli.js';
import { busMcpRoutes } from './routes/busMcp.js';
import { demoNoteRoutes } from './routes/demoNotes.js';
import { sessionRoutes } from './routes/sessions.js';
import { registerWsRoutes } from './ws.js';

async function main(): Promise<void> {
  const cfg = loadConfig();

  const loggerOpts =
    cfg.NODE_ENV === 'production'
      ? { level: 'info' as const }
      : {
          level: 'debug' as const,
          transport: { target: 'pino-pretty', options: { colorize: true } },
        };

  const app: FastifyInstance = Fastify({
    logger: loggerOpts,
    bodyLimit: 4 * 1024 * 1024,
  });

  await app.register(sensible);
  await app.register(cors, {
    origin: (origin, cb) => {
      // Same-origin / Node fetch / curl -> Origin header'i yok.
      if (!origin) return cb(null, true);

      // Development modunda hepsini kabul et: webview/admin port karisikligi
      // ve farkli VS Code webview ID'leri kullanim sirasinda CORS hatasi
      // yaratmasin.
      if (cfg.NODE_ENV !== 'production') return cb(null, true);

      if (cfg.corsOrigins.includes('*')) return cb(null, true);

      // VS Code/Cursor webview origin'leri 'vscode-webview://' veya
      // 'vscode-file://' prefixi tasir; bunlari guvenli kabul et.
      if (origin.startsWith('vscode-webview://') || origin.startsWith('vscode-file://')) {
        return cb(null, true);
      }

      if (cfg.corsOrigins.some((o) => o === origin || matchesWildcard(o, origin))) {
        return cb(null, true);
      }
      app.log.warn({ origin, allowed: cfg.corsOrigins }, 'CORS reddedildi');
      cb(new Error('CORS engellendi'), false);
    },
    credentials: true,
  });
  await app.register(rateLimit, {
    max: cfg.RATE_LIMIT_MAX,
    timeWindow: cfg.RATE_LIMIT_WINDOW,
    allowList: ['127.0.0.1'],
  });
  await app.register(websocket);
  await app.register(jwt, { secret: cfg.JWT_SECRET });

  attachAuthDecorators(app);

  // Global error handler -> tutarli error JSON
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof OrkestraError) {
      reply.status(err.statusCode).send(err.toJSON());
      return;
    }
    if (err instanceof ZodError) {
      reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'gecersiz input',
          details: err.issues,
          retryable: false,
        },
      });
      return;
    }
    req.log.error({ err }, 'unhandled error');
    const message = err instanceof Error ? err.message : 'sunucu hatasi';
    reply.status(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: cfg.NODE_ENV === 'production' ? 'sunucu hatasi' : message,
        retryable: false,
      },
    });
  });

  app.get('/health', async () => ({ ok: true, version: '0.1.0' }));

  await app.register(authRoutes);
  await app.register(authCliRoutes);
  await app.register(agentRoutes);
  await app.register(sessionRoutes);
  await app.register(adminRoutes);
  await app.register(demoNoteRoutes);
  await app.register(busMcpRoutes);
  registerWsRoutes(app);

  const close = async () => {
    app.log.info('shutting down...');
    try {
      await app.close();
      await disconnectPrisma();
    } catch (e) {
      app.log.error({ err: e }, 'shutdown error');
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);

  await app.listen({ host: cfg.HOST, port: cfg.PORT });
  app.log.info(`orkestra backend listening on ${cfg.HOST}:${cfg.PORT}`);
  app.log.info(`orchestra-bus MCP at ${cfg.PUBLIC_BACKEND_URL}/mcp/bus`);
}

function matchesWildcard(pattern: string, origin: string): boolean {
  if (!pattern.includes('*')) return false;
  const re = new RegExp(
    '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$',
  );
  return re.test(origin);
}

main().catch((e) => {
  console.error('fatal startup error:', e);
  process.exit(1);
});
