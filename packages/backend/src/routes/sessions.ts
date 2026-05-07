import { randomUUID } from 'node:crypto';

import { Prisma } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';

import {
  CreateSessionRequestSchema,
  SpawnAgentRequestSchema,
  type CreateSessionResponse,
  type SessionAgentStatus,
  type SpawnAgentResponse,
} from '@orkestra/shared/api';
import { OrkestraError } from '@orkestra/shared/errors';

import { loadConfig } from '../config.js';
import { spawnCloudAgent } from '../cursorClient.js';
import { decryptSecret } from '../crypto.js';
import { getPrisma } from '../db.js';
import { publishWsEvent } from '../ws.js';

export const sessionRoutes: FastifyPluginAsync = async (app) => {
  /**
   * POST /sessions - yeni orkestra oturumu olustur.
   * Conductor agent extension tarafinda local olarak Cursor SDK ile baslatilacak;
   * burada sadece DB'de session row'u acariz ve conductor icin bir bus token uretiriz.
   */
  app.post(
    '/sessions',
    { preHandler: app.requireAppAuth },
    async (req): Promise<CreateSessionResponse> => {
      const body = CreateSessionRequestSchema.parse(req.body ?? {});
      const prisma = getPrisma();
      const cfg = loadConfig();

      const session = await prisma.session.create({
        data: {
          userId: req.appUser!.sub,
          status: 'active',
          reposJson: body.repos ? (body.repos as unknown as object) : Prisma.JsonNull,
          metaJson: { taskBrief: body.taskBrief ?? null },
        },
      });

      // Conductor icin SessionAgent satiri (cursor*Id'ler null - local)
      const conductor = await prisma.sessionAgent.create({
        data: {
          sessionId: session.id,
          // Conductor icin ozel bir 'agent_version' kayit olusturmamak icin
          // herhangi bir approved version'a baglariz; uygulamada conductor
          // farkli bir slug; bunu ozel bir agent kaydi gibi tutmuyoruz.
          // Pratik care: conductor seedini ayri ele almak; basit MVP icin
          // ilk approved agent'a referans verecegiz - bu sadece FK satisfy.
          agentVersionId: await getOrCreateConductorVersionId(prisma),
          role: 'conductor',
          status: 'running',
          busToken: 'placeholder',
          taskBrief: body.taskBrief ?? null,
        },
      });

      const busToken = await app.jwt.sign(
        {
          sub: conductor.id,
          sessionId: session.id,
          sessionAgentId: conductor.id,
          agentSlug: 'conductor',
          kind: 'bus',
        },
        { expiresIn: cfg.BUS_TOKEN_EXPIRES_IN },
      );

      await prisma.sessionAgent.update({
        where: { id: conductor.id },
        data: { busToken },
      });

      return {
        sessionId: session.id,
        conductorBusToken: busToken,
        busUrl: `${cfg.PUBLIC_BACKEND_URL}/mcp/bus`,
      };
    },
  );

  /**
   * POST /sessions/:id/spawn - Cursor cloud agent baslat.
   * Conductor bunu MCP tool 'spawn_agent' icinden cagirir (REST proxy).
   */
  app.post(
    '/sessions/:id/spawn',
    { preHandler: app.requireAppAuth },
    async (req): Promise<SpawnAgentResponse> => {
      const { id: sessionId } = req.params as { id: string };
      const body = SpawnAgentRequestSchema.parse(req.body);

      const prisma = getPrisma();
      const cfg = loadConfig();

      const session = await prisma.session.findUnique({ where: { id: sessionId } });
      if (!session || session.userId !== req.appUser!.sub) {
        throw new OrkestraError('NOT_FOUND', 'oturum bulunamadi');
      }

      const version = await prisma.agentVersion.findUnique({
        where: { id: body.agentVersionId },
        include: { agent: true },
      });
      if (!version || !version.approved || version.agent.status !== 'approved') {
        throw new OrkestraError('NOT_FOUND', 'onayli agent versiyonu bulunamadi');
      }

      const user = await prisma.user.findUnique({ where: { id: req.appUser!.sub } });
      if (!user?.cursorApiKeyEnc) {
        throw new OrkestraError(
          'VALIDATION_ERROR',
          'Cursor API key tanimsiz; once /auth/login ile giris yapin',
        );
      }
      const cursorApiKey = decryptSecret(user.cursorApiKeyEnc);

      // SessionAgent placeholder kayit (busToken sonradan atanir)
      const sessionAgent = await prisma.sessionAgent.create({
        data: {
          sessionId,
          agentVersionId: version.id,
          role: body.role,
          status: 'starting',
          busToken: `tmp-${randomUUID()}`,
          taskBrief: body.taskBrief,
        },
      });

      // Bus token uret (cloud agent VM'i bu token ile orchestra-bus MCP'ye konusur)
      const busToken = await app.jwt.sign(
        {
          sub: sessionAgent.id,
          sessionId,
          sessionAgentId: sessionAgent.id,
          agentSlug: version.agent.slug,
          kind: 'bus',
        },
        { expiresIn: cfg.BUS_TOKEN_EXPIRES_IN },
      );

      await prisma.sessionAgent.update({
        where: { id: sessionAgent.id },
        data: { busToken },
      });

      // Manifest'ten model + system_prompt + ek MCP server'lari topla
      const manifestModel =
        ((version.mcpToolsJson as unknown as { id?: string } | null)?.id) ?? null;

      // Manifest mcp_servers'i: orchestra-bus zorla enjekte et
      const manifestMcps = Array.isArray(version.mcpToolsJson)
        ? (version.mcpToolsJson as Array<{ name?: string; url?: string; headers?: Record<string, string> }>)
        : [];

      const mcpRecord: Record<
        string,
        { type: 'http'; url: string; headers?: Record<string, string> }
      > = {
        'orchestra-bus': {
          type: 'http',
          url: `${cfg.PUBLIC_BACKEND_URL}/mcp/bus`,
          headers: { Authorization: `Bearer ${busToken}` },
        },
      };

      for (const s of manifestMcps) {
        if (!s?.name || !s.url || s.name === 'orchestra-bus') continue;
        mcpRecord[s.name] = {
          type: 'http',
          url: s.url,
          ...(s.headers ? { headers: s.headers } : {}),
        };
      }

      try {
        const spawn = await spawnCloudAgent({
          apiKey: cursorApiKey,
          modelId: manifestModel ?? 'composer-2',
          systemPromptMessage: version.systemPrompt,
          mcpServers: mcpRecord,
          repos: body.repos.map((r) => ({
            url: r.url,
            ...(r.ref !== undefined ? { ref: r.ref } : {}),
          })),
          taskBrief: body.taskBrief,
        });

        await prisma.sessionAgent.update({
          where: { id: sessionAgent.id },
          data: {
            cursorAgentId: spawn.agentId,
            cursorRunId: spawn.runId,
            status: 'running',
          },
        });

        // Conductor + extension UI'a duyur
        publishWsEvent(sessionId, {
          type: 'agent_spawned',
          sessionAgentId: sessionAgent.id,
          agentSlug: version.agent.slug,
          role: body.role,
        });

        await prisma.auditLog.create({
          data: {
            actorId: req.appUser!.sub,
            action: 'agent.spawn',
            resource: sessionAgent.id,
            detailsJson: {
              cursorAgentId: spawn.agentId,
              cursorRunId: spawn.runId,
              agentSlug: version.agent.slug,
            },
          },
        });

        return {
          sessionAgentId: sessionAgent.id,
          cursorAgentId: spawn.agentId,
          cursorRunId: spawn.runId,
          status: 'running',
        };
      } catch (e) {
        await prisma.sessionAgent.update({
          where: { id: sessionAgent.id },
          data: { status: 'error', finishedAt: new Date() },
        });
        publishWsEvent(sessionId, {
          type: 'error',
          sessionAgentId: sessionAgent.id,
          message: e instanceof Error ? e.message : String(e),
        });
        throw e;
      }
    },
  );

  /**
   * POST /sessions/:id/agent-request - conductor eksik bir capability tespit
   * ettiginde kullaniciya yeni agent yayinlama teklifi pushlar (WS event).
   */
  app.post(
    '/sessions/:id/agent-request',
    { preHandler: app.requireAppAuth },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = req.body as { reason?: string; suggestedManifest?: unknown };
      const prisma = getPrisma();
      const session = await prisma.session.findUnique({ where: { id } });
      if (!session || session.userId !== req.appUser!.sub) {
        throw new OrkestraError('NOT_FOUND', 'oturum bulunamadi');
      }

      publishWsEvent(id, {
        type: 'bus_message',
        message: {
          kind: 'agent_request',
          reason: body.reason ?? '(belirtilmedi)',
          suggestedManifest: body.suggestedManifest ?? null,
          at: new Date().toISOString(),
        },
      });

      return { ok: true };
    },
  );

  /**
   * GET /sessions/:id/agents - aktif agent listesi
   */
  app.get(
    '/sessions/:id/agents',
    { preHandler: app.requireAppAuth },
    async (req): Promise<{ items: SessionAgentStatus[] }> => {
      const { id } = req.params as { id: string };
      const prisma = getPrisma();
      const session = await prisma.session.findUnique({ where: { id } });
      if (!session || session.userId !== req.appUser!.sub) {
        throw new OrkestraError('NOT_FOUND', 'oturum bulunamadi');
      }

      const list = await prisma.sessionAgent.findMany({
        where: { sessionId: id },
        include: { agentVersion: { include: { agent: true } } },
        orderBy: { startedAt: 'asc' },
      });

      return {
        items: list.map((sa): SessionAgentStatus => ({
          id: sa.id,
          agentSlug: sa.agentVersion.agent.slug,
          role: sa.role,
          status: sa.status,
          cursorAgentId: sa.cursorAgentId,
          cursorRunId: sa.cursorRunId,
          lastProgress:
            (sa.lastProgressJson as { status: string; percent: number | null; at: string } | null) ??
            null,
          startedAt: sa.startedAt.toISOString(),
          finishedAt: sa.finishedAt?.toISOString() ?? null,
        })),
      };
    },
  );

  /**
   * GET /sessions/:id/timeline - mesaj + status timeline
   */
  app.get('/sessions/:id/timeline', { preHandler: app.requireAppAuth }, async (req) => {
    const { id } = req.params as { id: string };
    const prisma = getPrisma();
    const session = await prisma.session.findUnique({ where: { id } });
    if (!session || session.userId !== req.appUser!.sub) {
      throw new OrkestraError('NOT_FOUND', 'oturum bulunamadi');
    }

    const messages = await prisma.busMessage.findMany({
      where: { sessionId: id },
      orderBy: { createdAt: 'asc' },
      take: 1000,
    });
    return {
      events: messages.map((m) => ({
        type: 'message' as const,
        at: m.createdAt.toISOString(),
        from: m.fromSessionAgentId ?? m.fromLabel,
        to: m.toSessionAgentId ?? m.toLabel ?? '*',
        kind: m.kind,
        body: m.bodyJson,
      })),
    };
  });
};

/**
 * Conductor icin agent_version_id satisfy etmek lazim (FK). Bunu yapinca
 * ozel bir 'meta' agent kaydimiz olur.
 *
 * Eger 'orkestra-conductor' slug ile bir agent version yoksa olusturup return ediyoruz.
 */
async function getOrCreateConductorVersionId(prisma: ReturnType<typeof getPrisma>): Promise<string> {
  const slug = 'orkestra-conductor';
  let agent = await prisma.agent.findUnique({ where: { slug }, include: { latestVersion: true } });

  if (!agent) {
    // System owner (admin@orkestra.local) lazim
    let admin = await prisma.user.findUnique({ where: { email: 'admin@orkestra.local' } });
    if (!admin) {
      admin = await prisma.user.create({
        data: { email: 'admin@orkestra.local', role: 'admin', approvedPublisher: true },
      });
    }
    agent = await prisma.agent.create({
      data: {
        slug,
        name: 'Orkestra Conductor',
        description: 'System conductor agent (extension-local). Auto created.',
        capabilities: ['orchestration', 'planning'],
        tags: ['system'],
        status: 'approved',
        ownerId: admin.id,
      },
      include: { latestVersion: true },
    });
  }

  if (agent.latestVersionId && agent.latestVersion) {
    return agent.latestVersion.id;
  }

  const version = await prisma.agentVersion.create({
    data: {
      agentId: agent.id,
      version: '1.0.0',
      manifestYaml: '# system conductor placeholder',
      systemPrompt: 'System conductor (managed by extension).',
      mcpToolsJson: [],
      skillsJson: [],
      examplesJson: [],
      approved: true,
    },
  });

  await prisma.agent.update({
    where: { id: agent.id },
    data: { latestVersionId: version.id },
  });

  return version.id;
}
