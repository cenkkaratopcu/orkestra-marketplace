import { Prisma } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';

import {
  ApprovalDecisionSchema,
  PublishAgentRequestSchema,
  SearchAgentsQuerySchema,
  type AgentDetail,
  type AgentSummary,
  type PublishAgentResponse,
  type SearchAgentsResponse,
} from '@orkestra/shared/api';
import { OrkestraError } from '@orkestra/shared/errors';
import { parseAgentManifest } from '@orkestra/shared/manifest';

import { getPrisma } from '../db.js';
import { detectMaliciousManifest } from '../manifestSafety.js';

export const agentRoutes: FastifyPluginAsync = async (app) => {
  /**
   * GET /agents - search/list. Default approved-only unless ?status=... and admin.
   */
  app.get('/agents', { preHandler: app.requireAppAuth }, async (req): Promise<SearchAgentsResponse> => {
    const q = SearchAgentsQuerySchema.parse(req.query);
    const prisma = getPrisma();

    const isAdmin = req.appUser!.role === 'admin';
    const status = q.status ?? (isAdmin ? undefined : 'approved');

    const where: Parameters<typeof prisma.agent.findMany>[0] extends infer P
      ? P extends { where?: infer W }
        ? W
        : never
      : never = {};

    const wAny = where as Record<string, unknown>;
    if (status) wAny['status'] = status;
    if (q.capability) wAny['capabilities'] = { has: q.capability };
    if (q.tag) wAny['tags'] = { has: q.tag };
    if (q.q) {
      wAny['OR'] = [
        { name: { contains: q.q, mode: 'insensitive' } },
        { slug: { contains: q.q, mode: 'insensitive' } },
        { description: { contains: q.q, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.agent.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        take: q.limit,
        skip: q.offset,
        include: {
          owner: { select: { email: true } },
          latestVersion: { select: { id: true, version: true } },
        },
      }),
      prisma.agent.count({ where }),
    ]);

    return {
      items: items.map((a): AgentSummary => ({
        id: a.id,
        slug: a.slug,
        name: a.name,
        description: a.description,
        capabilities: a.capabilities,
        tags: a.tags,
        status: a.status,
        ownerId: a.ownerId,
        ownerEmail: a.owner.email,
        latestVersionId: a.latestVersionId,
        latestVersion: a.latestVersion?.version ?? null,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
      total,
    };
  });

  /**
   * GET /agents/:id - detail. Includes latest manifest yaml + version history.
   */
  app.get('/agents/:id', { preHandler: app.requireAppAuth }, async (req): Promise<AgentDetail> => {
    const { id } = req.params as { id: string };
    const prisma = getPrisma();

    const a = await prisma.agent.findUnique({
      where: { id },
      include: {
        owner: { select: { email: true } },
        versions: { orderBy: { createdAt: 'desc' } },
        latestVersion: true,
      },
    });
    if (!a) throw new OrkestraError('NOT_FOUND', 'agent bulunamadi');

    const isAdmin = req.appUser!.role === 'admin';
    const isOwner = req.appUser!.sub === a.ownerId;
    if (a.status !== 'approved' && !isAdmin && !isOwner) {
      throw new OrkestraError('FORBIDDEN', 'agent erisiminiz yok');
    }

    const manifestYaml = a.latestVersion?.manifestYaml ?? '';
    const { manifest } = parseAgentManifest(manifestYaml);

    return {
      id: a.id,
      slug: a.slug,
      name: a.name,
      description: a.description,
      capabilities: a.capabilities,
      tags: a.tags,
      status: a.status,
      ownerId: a.ownerId,
      ownerEmail: a.owner.email,
      latestVersionId: a.latestVersionId,
      latestVersion: a.latestVersion?.version ?? null,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
      manifest,
      versions: a.versions.map((v) => ({
        id: v.id,
        version: v.version,
        createdAt: v.createdAt.toISOString(),
        approved: v.approved,
      })),
    };
  });

  /**
   * POST /agents - publish. publisher veya admin rolu gerekir.
   * Status = 'pending', admin onayindan sonra 'approved'.
   */
  app.post(
    '/agents',
    { preHandler: [app.requireAppAuth, app.requireRole('publisher', 'admin')] },
    async (req): Promise<PublishAgentResponse> => {
      const body = PublishAgentRequestSchema.parse(req.body);

      let parsed;
      try {
        parsed = parseAgentManifest(body.manifestYaml);
      } catch (e) {
        throw new OrkestraError(
          'VALIDATION_ERROR',
          `manifest gecersiz: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      const m = parsed.manifest;

      const safety = detectMaliciousManifest(m);
      if (safety.blocked) {
        throw new OrkestraError(
          'VALIDATION_ERROR',
          `manifest guvenlik kontrolunden gecmedi: ${safety.reason}`,
          { details: safety },
        );
      }

      const prisma = getPrisma();
      const ownerId = req.appUser!.sub;

      // Slug uzerinden agent var mi?
      const existing = await prisma.agent.findUnique({ where: { slug: m.name } });

      if (existing && existing.ownerId !== ownerId && req.appUser!.role !== 'admin') {
        throw new OrkestraError('FORBIDDEN', 'bu slug baska bir kullaniciya ait');
      }

      const isAdmin = req.appUser!.role === 'admin';
      const initialStatus = isAdmin ? 'approved' : 'pending';

      const agent = existing
        ? await prisma.agent.update({
            where: { id: existing.id },
            data: {
              name: m.display_name ?? m.name,
              description: m.description,
              capabilities: m.capabilities,
              tags: m.tags ?? [],
              status: initialStatus,
            },
          })
        : await prisma.agent.create({
            data: {
              slug: m.name,
              name: m.display_name ?? m.name,
              description: m.description,
              capabilities: m.capabilities,
              tags: m.tags ?? [],
              ownerId,
              status: initialStatus,
            },
          });

      const version = await prisma.agentVersion.create({
        data: {
          agentId: agent.id,
          version: m.version,
          manifestYaml: body.manifestYaml,
          systemPrompt: m.system_prompt ?? '',
          mcpToolsJson: m.mcp_servers as unknown as object,
          rulesMd: m.rules ?? null,
          skillsJson: m.skills as unknown as object,
          examplesJson: m.examples as unknown as object,
          ioSchemaJson: (m.io_schema ?? Prisma.JsonNull) as unknown as object,
          approved: isAdmin,
        },
      });

      if (isAdmin) {
        await prisma.agent.update({
          where: { id: agent.id },
          data: { latestVersionId: version.id },
        });
      }

      await prisma.auditLog.create({
        data: {
          actorId: ownerId,
          action: 'agent.publish',
          resource: agent.id,
          detailsJson: { version: m.version, status: initialStatus },
        },
      });

      return {
        agentId: agent.id,
        versionId: version.id,
        status: initialStatus,
      };
    },
  );

  /**
   * POST /agents/:id/versions/:vid/decision - approve/reject. admin only.
   */
  app.post(
    '/agents/:id/versions/:vid/decision',
    { preHandler: [app.requireAppAuth, app.requireRole('admin')] },
    async (req) => {
      const { id, vid } = req.params as { id: string; vid: string };
      const body = ApprovalDecisionSchema.parse(req.body);

      const prisma = getPrisma();
      const version = await prisma.agentVersion.findUnique({ where: { id: vid } });
      if (!version || version.agentId !== id) {
        throw new OrkestraError('NOT_FOUND', 'version bulunamadi');
      }

      await prisma.approval.create({
        data: {
          agentVersionId: vid,
          reviewerId: req.appUser!.sub,
          decision: body.decision,
          comment: body.comment ?? null,
        },
      });

      if (body.decision === 'approve') {
        await prisma.agentVersion.update({
          where: { id: vid },
          data: { approved: true },
        });
        await prisma.agent.update({
          where: { id },
          data: { status: 'approved', latestVersionId: vid },
        });
      } else {
        await prisma.agent.update({
          where: { id },
          data: { status: 'rejected' },
        });
      }

      await prisma.auditLog.create({
        data: {
          actorId: req.appUser!.sub,
          action: `agent.${body.decision}`,
          resource: id,
          detailsJson: { versionId: vid, comment: body.comment ?? null },
        },
      });

      return { ok: true };
    },
  );
};
