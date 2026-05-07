import {
  BroadcastArgsSchema,
  BusMessageSchema,
  DelegateSubtaskArgsSchema,
  RequestResponseArgsSchema,
  ReportProgressArgsSchema,
  SendToAgentArgsSchema,
  WaitForMessageArgsSchema,
} from '@orkestra/shared/messages';
import { OrkestraError } from '@orkestra/shared/errors';

import { type BusJwtPayload } from './auth.js';
import { getBusListener, type NotifyPayload } from './busListener.js';
import { getPrisma } from './db.js';
import { publishWsEvent } from './ws.js';

/**
 * Bus tool implementations. Bunlar hem MCP HTTP endpoint'inden cagriliyor
 * (cloud agentlar) hem extension Conductor REST proxy'sinden (local).
 *
 * agent context: BusJwtPayload (sub = sessionAgentId, sessionId, agentSlug).
 */

export interface BusContext {
  agent: BusJwtPayload;
}

async function persistAndNotify(
  ctx: BusContext,
  args: {
    toSessionAgentId: string | null;
    toLabel: string | null;
    kind: string;
    correlationId?: string;
    body: unknown;
  },
): Promise<{ messageId: string; createdAt: Date }> {
  const prisma = getPrisma();
  const msg = await prisma.busMessage.create({
    data: {
      sessionId: ctx.agent.sessionId,
      fromSessionAgentId:
        ctx.agent.agentSlug === 'conductor' ? null : ctx.agent.sessionAgentId,
      fromLabel: ctx.agent.agentSlug,
      toSessionAgentId: args.toSessionAgentId,
      toLabel: args.toLabel,
      kind: args.kind as 'request' | 'response' | 'event' | 'progress' | 'error' | 'broadcast',
      correlationId: args.correlationId ?? null,
      bodyJson: (args.body ?? {}) as object,
    },
  });

  const payload: NotifyPayload = {
    messageId: msg.id,
    sessionId: ctx.agent.sessionId,
    to: args.toSessionAgentId ?? '*',
    kind: args.kind,
    ...(args.correlationId ? { correlationId: args.correlationId } : {}),
  };
  await getBusListener().notify(ctx.agent.sessionId, payload);

  publishWsEvent(ctx.agent.sessionId, {
    type: 'bus_message',
    message: {
      id: msg.id,
      from: msg.fromLabel,
      to: msg.toLabel ?? msg.toSessionAgentId ?? '*',
      kind: msg.kind,
      body: msg.bodyJson,
      createdAt: msg.createdAt.toISOString(),
    },
  });

  return { messageId: msg.id, createdAt: msg.createdAt };
}

async function ensureSameSession(
  ctx: BusContext,
  targetSessionAgentId: string | 'conductor',
): Promise<{ id: string | null; label: string }> {
  if (targetSessionAgentId === 'conductor') {
    return { id: null, label: 'conductor' };
  }
  const prisma = getPrisma();
  const target = await prisma.sessionAgent.findUnique({
    where: { id: targetSessionAgentId },
    include: { agentVersion: { include: { agent: true } } },
  });
  if (!target) {
    throw new OrkestraError('NOT_FOUND', `hedef agent yok: ${targetSessionAgentId}`);
  }
  if (target.sessionId !== ctx.agent.sessionId) {
    // Agent sadece kendi session'inda mesajlasabilir
    throw new OrkestraError('FORBIDDEN', 'farkli oturumdaki agent ile mesajlasilamaz');
  }
  return { id: target.id, label: target.agentVersion.agent.slug };
}

export async function toolSendToAgent(
  ctx: BusContext,
  rawArgs: unknown,
): Promise<{ ok: true; messageId: string }> {
  const args = SendToAgentArgsSchema.parse(rawArgs);
  const target = await ensureSameSession(ctx, args.targetAgentId);
  const r = await persistAndNotify(ctx, {
    toSessionAgentId: target.id,
    toLabel: target.label,
    kind: args.kind,
    ...(args.correlationId ? { correlationId: args.correlationId } : {}),
    body: args.body,
  });
  return { ok: true, messageId: r.messageId };
}

export async function toolBroadcast(
  ctx: BusContext,
  rawArgs: unknown,
): Promise<{ ok: true; messageId: string }> {
  const args = BroadcastArgsSchema.parse(rawArgs);
  const r = await persistAndNotify(ctx, {
    toSessionAgentId: null,
    toLabel: '*',
    kind: 'broadcast',
    body: args.body,
  });
  return { ok: true, messageId: r.messageId };
}

export async function toolReportProgress(
  ctx: BusContext,
  rawArgs: unknown,
): Promise<{ ok: true; messageId: string }> {
  const args = ReportProgressArgsSchema.parse(rawArgs);
  const prisma = getPrisma();
  await prisma.sessionAgent.update({
    where: { id: ctx.agent.sessionAgentId },
    data: {
      lastProgressJson: {
        status: args.status,
        percent: args.percent ?? null,
        at: new Date().toISOString(),
      },
    },
  });
  const r = await persistAndNotify(ctx, {
    toSessionAgentId: null,
    toLabel: 'conductor',
    kind: 'progress',
    body: { status: args.status, percent: args.percent ?? null, artifacts: args.artifacts ?? [] },
  });
  publishWsEvent(ctx.agent.sessionId, {
    type: 'progress',
    sessionAgentId: ctx.agent.sessionAgentId,
    status: args.status,
    percent: args.percent ?? null,
  });
  return { ok: true, messageId: r.messageId };
}

export async function toolListActiveAgents(ctx: BusContext): Promise<{
  agents: Array<{ id: string; slug: string; role: string; status: string; capabilities: string[] }>;
}> {
  const prisma = getPrisma();
  const list = await prisma.sessionAgent.findMany({
    where: { sessionId: ctx.agent.sessionId },
    include: { agentVersion: { include: { agent: true } } },
  });
  return {
    agents: list.map((sa) => ({
      id: sa.id,
      slug: sa.agentVersion.agent.slug,
      role: sa.role,
      status: sa.status,
      capabilities: sa.agentVersion.agent.capabilities,
    })),
  };
}

/**
 * wait_for_message: blocking call. Once konsume edilebilen, hedefi bu agent
 * (veya broadcast) olan ilk mesaji bul ve `consumedAt` set et. Hicbiri yoksa
 * LISTEN/NOTIFY ile bekle ya da timeout dolunca null don.
 */
export async function toolWaitForMessage(
  ctx: BusContext,
  rawArgs: unknown,
): Promise<{ message: unknown | null }> {
  const args = WaitForMessageArgsSchema.parse(rawArgs);
  const prisma = getPrisma();

  const fetchOne = async () => {
    return prisma.busMessage.findFirst({
      where: {
        sessionId: ctx.agent.sessionId,
        consumedAt: null,
        OR: [
          { toSessionAgentId: ctx.agent.sessionAgentId },
          { toSessionAgentId: null, fromSessionAgentId: { not: ctx.agent.sessionAgentId } }, // broadcast - exclude self
        ],
        ...(args.filter?.from ? { fromLabel: args.filter.from } : {}),
        ...(args.filter?.kind ? { kind: args.filter.kind as never } : {}),
        ...(args.filter?.correlationId ? { correlationId: args.filter.correlationId } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });
  };

  const consume = async (id: string) => {
    await prisma.busMessage.update({ where: { id }, data: { consumedAt: new Date() } });
  };

  // Quick path: zaten birikmis mesaj varsa hemen dondur
  let msg = await fetchOne();
  if (msg) {
    await consume(msg.id);
    return { message: shapeMessage(msg) };
  }

  // Bloklayici: NOTIFY kanalina abone ol
  return await new Promise(async (resolve) => {
    let timer: NodeJS.Timeout | undefined;
    let unsub: (() => void) | undefined;
    let resolved = false;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      unsub?.();
    };

    const tryDeliver = async () => {
      if (resolved) return;
      const found = await fetchOne();
      if (found) {
        resolved = true;
        cleanup();
        await consume(found.id);
        resolve({ message: shapeMessage(found) });
      }
    };

    unsub = await getBusListener().subscribe(ctx.agent.sessionId, () => {
      void tryDeliver();
    });

    timer = setTimeout(() => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve({ message: null });
    }, args.timeoutMs);

    // Race: NOTIFY arasinda gelmis olabilecek mesaj
    void tryDeliver();
  });
}

/**
 * request_response: gonderir + ayni correlationId ile response bekler.
 */
export async function toolRequestResponse(
  ctx: BusContext,
  rawArgs: unknown,
): Promise<{ response: unknown }> {
  const args = RequestResponseArgsSchema.parse(rawArgs);
  const target = await ensureSameSession(ctx, args.targetAgentId);
  const correlationId = `req-${ctx.agent.sessionAgentId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  await persistAndNotify(ctx, {
    toSessionAgentId: target.id,
    toLabel: target.label,
    kind: 'request',
    correlationId,
    body: args.payload,
  });

  // Response bekle
  const result = await toolWaitForMessage(ctx, {
    timeoutMs: args.timeoutMs,
    filter: { kind: 'response', correlationId },
  });

  if (!result.message) {
    throw new OrkestraError('BUS_TIMEOUT', `request_response timeout (${args.timeoutMs}ms)`, {
      details: { targetAgentId: args.targetAgentId, correlationId },
    });
  }
  const parsed = BusMessageSchema.partial({ id: true, createdAt: true }).parse(result.message);
  return { response: parsed.body };
}

/**
 * delegate_subtask: hedef agent'a 'request' tipinde subtask gonder, response ile sozlesmeyi tamamla.
 * Esasen request_response uzerine ince bir wrapper.
 */
export async function toolDelegateSubtask(
  ctx: BusContext,
  rawArgs: unknown,
): Promise<{ result: unknown }> {
  const args = DelegateSubtaskArgsSchema.parse(rawArgs);
  const r = await toolRequestResponse(ctx, {
    targetAgentId: args.targetAgentId,
    payload: { type: 'subtask', subtask: args.subtask },
    timeoutMs: args.timeoutMs,
  });
  return { result: r.response };
}

function shapeMessage(m: {
  id: string;
  sessionId: string;
  fromLabel: string;
  fromSessionAgentId: string | null;
  toSessionAgentId: string | null;
  toLabel: string | null;
  kind: string;
  correlationId: string | null;
  bodyJson: unknown;
  createdAt: Date;
}): unknown {
  return {
    id: m.id,
    sessionId: m.sessionId,
    from: m.fromSessionAgentId ?? m.fromLabel,
    to: m.toSessionAgentId ?? m.toLabel ?? '*',
    kind: m.kind,
    correlationId: m.correlationId ?? undefined,
    body: m.bodyJson,
    createdAt: m.createdAt.toISOString(),
  };
}

// =====================================================================
// MCP tool descriptors (used by the HTTP MCP endpoint to advertise tools)
// =====================================================================

export const BUS_TOOL_DESCRIPTORS = [
  {
    name: 'send_to_agent',
    description:
      'Ayni oturumdaki bir baska agente fire-and-forget mesaj gonder. Yanit beklemez.',
    inputSchema: {
      type: 'object',
      properties: {
        targetAgentId: { type: 'string', description: 'Hedef session_agent.id veya \"conductor\"' },
        body: { description: 'Serbest JSON govde' },
        kind: { type: 'string', enum: ['event', 'request', 'response', 'progress', 'error'] },
        correlationId: { type: 'string' },
      },
      required: ['targetAgentId', 'body'],
    },
  },
  {
    name: 'request_response',
    description:
      'Ayni oturumdaki bir agente request gonderir ve yanitini bekler (correlationId ile).',
    inputSchema: {
      type: 'object',
      properties: {
        targetAgentId: { type: 'string' },
        payload: {},
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 1800000 },
      },
      required: ['targetAgentId', 'payload'],
    },
  },
  {
    name: 'wait_for_message',
    description:
      'Inbox\'tan ilk uygun mesaji al; yoksa timeoutMs sure boyunca bekler.',
    inputSchema: {
      type: 'object',
      properties: {
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 1800000 },
        filter: {
          type: 'object',
          properties: {
            from: { type: 'string' },
            kind: { type: 'string' },
            correlationId: { type: 'string' },
          },
        },
      },
    },
  },
  {
    name: 'delegate_subtask',
    description:
      'Bir subtaski hedef agente delege et ve tamamlanma response\'u bekle.',
    inputSchema: {
      type: 'object',
      properties: {
        targetAgentId: { type: 'string' },
        subtask: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            input: {},
            expectedArtifacts: { type: 'array', items: { type: 'string' } },
          },
          required: ['title', 'description'],
        },
        timeoutMs: { type: 'integer' },
      },
      required: ['targetAgentId', 'subtask'],
    },
  },
  {
    name: 'broadcast_to_session',
    description: 'Tum oturum uyelerine broadcast (kind=broadcast).',
    inputSchema: {
      type: 'object',
      properties: { body: {} },
      required: ['body'],
    },
  },
  {
    name: 'list_active_agents',
    description: 'Bu oturumdaki tum agent\'lari (id, slug, role, status, capabilities) listeler.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'report_progress',
    description: 'Conductor + UI icin durum raporla (status + opsiyonel percent + artifacts).',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        percent: { type: 'number', minimum: 0, maximum: 100 },
        artifacts: { type: 'array', items: { type: 'string' } },
      },
      required: ['status'],
    },
  },
] as const;
