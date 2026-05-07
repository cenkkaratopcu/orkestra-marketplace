import type { FastifyPluginAsync } from 'fastify';

import { OrkestraError } from '@orkestra/shared/errors';

import { decryptSecret } from '../crypto.js';
import { getCloudRun } from '../cursorClient.js';
import { getPrisma } from '../db.js';

export const adminRoutes: FastifyPluginAsync = async (app) => {
  /**
   * GET /admin/stats - dashboard ozetleri.
   */
  app.get(
    '/admin/stats',
    { preHandler: [app.requireAppAuth, app.requireRole('admin')] },
    async () => {
      const prisma = getPrisma();
      const [
        totalAgents,
        approvedAgents,
        pendingAgents,
        rejectedAgents,
        totalUsers,
        publisherUsers,
        adminUsers,
        activeSessions,
        totalSessions,
        runningAgents,
        totalAgentRuns,
        totalBusMessages,
        last24hAuditCount,
      ] = await Promise.all([
        prisma.agent.count(),
        prisma.agent.count({ where: { status: 'approved' } }),
        prisma.agent.count({ where: { status: 'pending' } }),
        prisma.agent.count({ where: { status: 'rejected' } }),
        prisma.user.count(),
        prisma.user.count({ where: { approvedPublisher: true } }),
        prisma.user.count({ where: { role: 'admin' } }),
        prisma.session.count({ where: { status: 'active' } }),
        prisma.session.count(),
        prisma.sessionAgent.count({
          where: { status: { in: ['starting', 'running', 'waiting'] } },
        }),
        prisma.sessionAgent.count(),
        prisma.busMessage.count(),
        prisma.auditLog.count({
          where: { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
        }),
      ]);

      return {
        agents: {
          total: totalAgents,
          approved: approvedAgents,
          pending: pendingAgents,
          rejected: rejectedAgents,
        },
        users: { total: totalUsers, publishers: publisherUsers, admins: adminUsers },
        sessions: { total: totalSessions, active: activeSessions },
        agentRuns: { total: totalAgentRuns, running: runningAgents },
        bus: { totalMessages: totalBusMessages },
        audit: { last24h: last24hAuditCount },
      };
    },
  );

  /**
   * GET /admin/active-agents - su an calisan / bekleyen tum SessionAgent'lar.
   * Dashboard'in cekirdeginde gosterilir; refresh ile real-time'a yakin.
   */
  app.get(
    '/admin/active-agents',
    { preHandler: [app.requireAppAuth, app.requireRole('admin')] },
    async (req) => {
      const q = req.query as { limit?: string };
      const limit = Math.min(Number(q.limit ?? 100), 500);
      const prisma = getPrisma();
      const items = await prisma.sessionAgent.findMany({
        where: { status: { in: ['starting', 'running', 'waiting'] } },
        orderBy: { startedAt: 'desc' },
        take: limit,
        include: {
          session: {
            include: { user: { select: { email: true } } },
          },
          agentVersion: {
            include: { agent: { select: { slug: true, name: true } } },
          },
        },
      });
      return {
        items: items.map((a) => ({
          id: a.id,
          sessionId: a.sessionId,
          status: a.status,
          role: a.role,
          startedAt: a.startedAt.toISOString(),
          taskBrief: a.taskBrief,
          cursorAgentId: a.cursorAgentId,
          cursorRunId: a.cursorRunId,
          ownerEmail: a.session.user.email,
          agent: {
            slug: a.agentVersion.agent.slug,
            name: a.agentVersion.agent.name,
            version: a.agentVersion.version,
          },
        })),
      };
    },
  );

  /**
   * GET /admin/sessions/recent - son session'lar (active + finished karisik).
   */
  app.get(
    '/admin/sessions/recent',
    { preHandler: [app.requireAppAuth, app.requireRole('admin')] },
    async (req) => {
      const q = req.query as { limit?: string };
      const limit = Math.min(Number(q.limit ?? 25), 100);
      const prisma = getPrisma();
      const sessions = await prisma.session.findMany({
        orderBy: { startedAt: 'desc' },
        take: limit,
        include: {
          user: { select: { email: true } },
          _count: { select: { agents: true, messages: true } },
        },
      });
      return {
        items: sessions.map((s) => ({
          id: s.id,
          status: s.status,
          ownerEmail: s.user.email,
          startedAt: s.startedAt.toISOString(),
          finishedAt: s.finishedAt?.toISOString() ?? null,
          agentCount: s._count.agents,
          messageCount: s._count.messages,
        })),
      };
    },
  );

  /**
   * POST /admin/sessions/:id/cancel - acil durdurma.
   */
  app.post(
    '/admin/sessions/:id/cancel',
    { preHandler: [app.requireAppAuth, app.requireRole('admin')] },
    async (req) => {
      const { id } = req.params as { id: string };
      const prisma = getPrisma();
      const s = await prisma.session.findUnique({ where: { id } });
      if (!s) throw new OrkestraError('NOT_FOUND', 'session bulunamadi');
      const updated = await prisma.session.update({
        where: { id },
        data: {
          status: 'cancelled',
          finishedAt: new Date(),
          agents: {
            updateMany: {
              where: { status: { in: ['starting', 'running', 'waiting'] } },
              data: { status: 'cancelled', finishedAt: new Date() },
            },
          },
        },
      });
      await prisma.auditLog.create({
        data: {
          actorId: req.appUser!.sub,
          action: 'session.cancel',
          resource: id,
          detailsJson: { previousStatus: s.status },
        },
      });
      return { id: updated.id, status: updated.status };
    },
  );

  /**
   * GET /admin/audit - paginated audit log for admin dashboard.
   * Phase 6: hardening / observability.
   */
  app.get(
    '/admin/audit',
    { preHandler: [app.requireAppAuth, app.requireRole('admin')] },
    async (req) => {
      const q = req.query as { limit?: string; offset?: string; action?: string };
      const limit = Math.min(Number(q.limit ?? 50), 200);
      const offset = Math.max(Number(q.offset ?? 0), 0);
      const prisma = getPrisma();
      const where = q.action ? { action: q.action } : {};
      const [items, total] = await Promise.all([
        prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: limit,
          skip: offset,
          include: { actor: { select: { email: true } } },
        }),
        prisma.auditLog.count({ where }),
      ]);
      return {
        items: items.map((r) => ({
          id: r.id,
          action: r.action,
          resource: r.resource,
          actorEmail: r.actor?.email ?? null,
          detailsJson: r.detailsJson,
          createdAt: r.createdAt.toISOString(),
        })),
        total,
        limit,
        offset,
      };
    },
  );

  /**
   * GET /admin/users - basit user listesi.
   */
  app.get(
    '/admin/users',
    { preHandler: [app.requireAppAuth, app.requireRole('admin')] },
    async () => {
      const prisma = getPrisma();
      const users = await prisma.user.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          email: true,
          role: true,
          approvedPublisher: true,
          createdAt: true,
        },
      });
      return { items: users };
    },
  );

  /**
   * POST /admin/users/:id - role / approvedPublisher guncelle.
   */
  app.post(
    '/admin/users/:id',
    { preHandler: [app.requireAppAuth, app.requireRole('admin')] },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = req.body as {
        role?: 'user' | 'publisher' | 'admin';
        approvedPublisher?: boolean;
      };
      const prisma = getPrisma();
      const u = await prisma.user.update({
        where: { id },
        data: {
          ...(body.role ? { role: body.role } : {}),
          ...(body.approvedPublisher !== undefined
            ? { approvedPublisher: body.approvedPublisher }
            : {}),
        },
      });
      await prisma.auditLog.create({
        data: {
          actorId: req.appUser!.sub,
          action: 'user.update',
          resource: id,
          detailsJson: body as object,
        },
      });
      return { id: u.id, email: u.email, role: u.role, approvedPublisher: u.approvedPublisher };
    },
  );

  /**
   * POST /admin/sessions/:sid/agents/:said/sync - cloud agent durumunu Cursor'dan
   * cek, DB'yi guncelle (cost tracking icin de uretici olur).
   */
  app.post(
    '/admin/sessions/:sid/agents/:said/sync',
    { preHandler: app.requireAppAuth },
    async (req) => {
      const { sid, said } = req.params as { sid: string; said: string };
      const prisma = getPrisma();
      const sessionAgent = await prisma.sessionAgent.findUnique({
        where: { id: said },
        include: { session: true },
      });
      if (!sessionAgent || sessionAgent.sessionId !== sid) {
        throw new OrkestraError('NOT_FOUND', 'agent bulunamadi');
      }
      if (sessionAgent.session.userId !== req.appUser!.sub && req.appUser!.role !== 'admin') {
        throw new OrkestraError('FORBIDDEN', 'erisim yok');
      }
      if (!sessionAgent.cursorAgentId || !sessionAgent.cursorRunId) {
        return { status: sessionAgent.status, info: 'cursor agent yok' };
      }
      const user = await prisma.user.findUnique({
        where: { id: sessionAgent.session.userId },
      });
      if (!user?.cursorApiKeyEnc) {
        throw new OrkestraError('VALIDATION_ERROR', 'kullanicinin Cursor key tanimsiz');
      }
      const apiKey = decryptSecret(user.cursorApiKeyEnc);
      const r = await getCloudRun({
        apiKey,
        agentId: sessionAgent.cursorAgentId,
        runId: sessionAgent.cursorRunId,
      });
      const mapStatus = (s: string): 'running' | 'finished' | 'error' | 'cancelled' => {
        if (s === 'finished') return 'finished';
        if (s === 'error') return 'error';
        if (s === 'cancelled') return 'cancelled';
        return 'running';
      };
      await prisma.sessionAgent.update({
        where: { id: said },
        data: {
          status: mapStatus(r.status),
          ...(r.status === 'finished' || r.status === 'error' || r.status === 'cancelled'
            ? { finishedAt: new Date() }
            : {}),
        },
      });
      await prisma.auditLog.create({
        data: {
          actorId: req.appUser!.sub,
          action: 'session_agent.sync',
          resource: said,
          detailsJson: { status: r.status, result: JSON.stringify(r.result ?? null) },
        },
      });
      return { status: r.status, result: r.result };
    },
  );
};
