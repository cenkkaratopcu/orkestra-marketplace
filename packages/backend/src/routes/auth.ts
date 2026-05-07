import type { FastifyPluginAsync } from 'fastify';

import {
  LoginRequestSchema,
  type LoginResponse,
} from '@orkestra/shared/api';
import { OrkestraError } from '@orkestra/shared/errors';

import { encryptSecret } from '../crypto.js';
import { getPrisma } from '../db.js';

export const authRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Login: Cursor API key ile giris.
   *
   * Strateji:
   *  - Email + cursorApiKey alinir
   *  - cursorApiKey Cursor API'sine basit bir Cursor.models.list ile dogrulanir
   *    (separate process - SDK Cursor.models.list cagrisi)
   *  - User upsert; rolu degistirmeyiz (admin/publisher manuel atanir)
   *  - JWT (kind: 'app') doner
   */
  app.post('/auth/login', async (req) => {
    const body = LoginRequestSchema.parse(req.body);

    // Sade dogrulama: anahtar uzunluk + prefix kontrolu (gercek dogrulamayi
    // backend cagri ile yapacagiz; runtime'da Cursor.models.list cagrilir).
    if (body.cursorApiKey.length < 20) {
      throw new OrkestraError('VALIDATION_ERROR', 'Cursor API key gecersiz');
    }

    // Daha sika dogrulama: Cursor.models.list ile anahtarin gecerli oldugunu test et.
    // Network failure yumusak ele alinir; ag yoksa login yine de yapilabilir.
    let cursorVerified = false;
    try {
      const { Cursor } = await import('@cursor/sdk');
      await Cursor.models.list({ apiKey: body.cursorApiKey });
      cursorVerified = true;
    } catch (e) {
      app.log.warn({ err: e }, 'Cursor API key dogrulanamadi (offline veya gecersiz)');
    }

    const prisma = getPrisma();
    const user = await prisma.user.upsert({
      where: { email: body.email },
      create: {
        email: body.email,
        role: 'user',
        cursorApiKeyEnc: encryptSecret(body.cursorApiKey),
      },
      update: {
        cursorApiKeyEnc: encryptSecret(body.cursorApiKey),
      },
    });

    const token = await app.jwt.sign(
      { sub: user.id, email: user.email, role: user.role, kind: 'app' },
      { expiresIn: '7d' },
    );

    const resp: LoginResponse & { cursorVerified: boolean } = {
      token,
      user: { id: user.id, email: user.email, role: user.role },
      cursorVerified,
    };
    return resp;
  });

  app.get(
    '/auth/me',
    { preHandler: app.requireAppAuth },
    async (req) => {
      const prisma = getPrisma();
      const user = await prisma.user.findUnique({ where: { id: req.appUser!.sub } });
      if (!user) throw new OrkestraError('NOT_FOUND', 'kullanici bulunamadi');
      return {
        id: user.id,
        email: user.email,
        role: user.role,
        approvedPublisher: user.approvedPublisher,
      };
    },
  );

  /**
   * GET /me/stats - kullanicinin kendi dashboard ozeti.
   */
  app.get('/me/stats', { preHandler: app.requireAppAuth }, async (req) => {
    const prisma = getPrisma();
    const userId = req.appUser!.sub;
    const [
      ownedAgents,
      approvedOwned,
      pendingOwned,
      totalSessions,
      activeSessions,
      myActiveAgentRuns,
      marketplaceApproved,
    ] = await Promise.all([
      prisma.agent.count({ where: { ownerId: userId } }),
      prisma.agent.count({ where: { ownerId: userId, status: 'approved' } }),
      prisma.agent.count({ where: { ownerId: userId, status: 'pending' } }),
      prisma.session.count({ where: { userId } }),
      prisma.session.count({ where: { userId, status: 'active' } }),
      prisma.sessionAgent.count({
        where: {
          session: { userId },
          status: { in: ['starting', 'running', 'waiting'] },
        },
      }),
      prisma.agent.count({ where: { status: 'approved' } }),
    ]);
    return {
      ownedAgents: { total: ownedAgents, approved: approvedOwned, pending: pendingOwned },
      sessions: { total: totalSessions, active: activeSessions },
      activeAgentRuns: myActiveAgentRuns,
      marketplace: { approved: marketplaceApproved },
    };
  });

  /**
   * GET /me/sessions - kullanicinin kendi oturumlari (active + recent).
   */
  app.get('/me/sessions', { preHandler: app.requireAppAuth }, async (req) => {
    const q = req.query as { limit?: string };
    const limit = Math.min(Number(q.limit ?? 20), 100);
    const prisma = getPrisma();
    const sessions = await prisma.session.findMany({
      where: { userId: req.appUser!.sub },
      orderBy: { startedAt: 'desc' },
      take: limit,
      include: {
        _count: { select: { agents: true, messages: true } },
        agents: {
          where: { status: { in: ['starting', 'running', 'waiting'] } },
          select: {
            id: true,
            role: true,
            status: true,
            agentVersion: { select: { agent: { select: { slug: true, name: true } } } },
          },
        },
      },
    });
    return {
      items: sessions.map((s) => ({
        id: s.id,
        status: s.status,
        startedAt: s.startedAt.toISOString(),
        finishedAt: s.finishedAt?.toISOString() ?? null,
        agentCount: s._count.agents,
        messageCount: s._count.messages,
        meta: s.metaJson,
        runningAgents: s.agents.map((a) => ({
          id: a.id,
          role: a.role,
          status: a.status,
          slug: a.agentVersion.agent.slug,
          name: a.agentVersion.agent.name,
        })),
      })),
    };
  });

  /**
   * GET /me/agents - kullanicinin yayinladigi agentlar.
   */
  app.get('/me/agents', { preHandler: app.requireAppAuth }, async (req) => {
    const prisma = getPrisma();
    const items = await prisma.agent.findMany({
      where: { ownerId: req.appUser!.sub },
      orderBy: { updatedAt: 'desc' },
      include: { latestVersion: { select: { version: true, approved: true } } },
    });
    return {
      items: items.map((a) => ({
        id: a.id,
        slug: a.slug,
        name: a.name,
        description: a.description,
        capabilities: a.capabilities,
        tags: a.tags,
        status: a.status,
        latestVersion: a.latestVersion?.version ?? null,
        latestVersionApproved: a.latestVersion?.approved ?? false,
        updatedAt: a.updatedAt.toISOString(),
      })),
    };
  });
};
