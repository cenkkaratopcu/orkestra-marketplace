import { z } from 'zod';

/**
 * Inter-agent ve agent <-> conductor mesajlasmasi icin schema'lar.
 * Orchestra Bus (HTTP MCP) bu mesajlari Postgres uzerinden push/pull eder.
 */

export const BusMessageKindSchema = z.enum([
  'request',
  'response',
  'event',
  'progress',
  'error',
  'broadcast',
]);
export type BusMessageKind = z.infer<typeof BusMessageKindSchema>;

export const BusMessageSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  /** Sender session_agent.id (or 'conductor' literal). */
  from: z.string().min(1),
  /** Recipient session_agent.id, '*' for broadcast, or 'conductor'. */
  to: z.string().min(1),
  kind: BusMessageKindSchema,
  /** Used to correlate request <-> response. */
  correlationId: z.string().optional(),
  /** Free-form JSON body. Convention: { text?, payload?, status?, percent?, error? } */
  body: z.unknown(),
  createdAt: z.string().datetime(),
});
export type BusMessage = z.infer<typeof BusMessageSchema>;

/** Helper to create a partial bus message; backend fills id/createdAt. */
export const NewBusMessageSchema = BusMessageSchema.omit({
  id: true,
  createdAt: true,
});
export type NewBusMessage = z.infer<typeof NewBusMessageSchema>;

// =====================================================================
// Tool argument schemas (used by Orchestra Bus MCP server tool handlers)
// =====================================================================

export const SendToAgentArgsSchema = z.object({
  targetAgentId: z.string().min(1),
  body: z.unknown(),
  kind: BusMessageKindSchema.default('event'),
  correlationId: z.string().optional(),
});
export type SendToAgentArgs = z.infer<typeof SendToAgentArgsSchema>;

export const RequestResponseArgsSchema = z.object({
  targetAgentId: z.string().min(1),
  payload: z.unknown(),
  /** Default 5 minutes; max 30 minutes. */
  timeoutMs: z.number().int().positive().max(30 * 60 * 1000).default(5 * 60 * 1000),
});
export type RequestResponseArgs = z.infer<typeof RequestResponseArgsSchema>;

export const WaitForMessageArgsSchema = z.object({
  timeoutMs: z.number().int().positive().max(30 * 60 * 1000).default(60 * 1000),
  filter: z
    .object({
      from: z.string().optional(),
      kind: BusMessageKindSchema.optional(),
      correlationId: z.string().optional(),
    })
    .optional(),
});
export type WaitForMessageArgs = z.infer<typeof WaitForMessageArgsSchema>;

export const DelegateSubtaskArgsSchema = z.object({
  targetAgentId: z.string().min(1),
  subtask: z.object({
    title: z.string().min(1),
    description: z.string().min(1),
    input: z.unknown().optional(),
    expectedArtifacts: z.array(z.string()).optional(),
  }),
  timeoutMs: z.number().int().positive().max(60 * 60 * 1000).default(15 * 60 * 1000),
});
export type DelegateSubtaskArgs = z.infer<typeof DelegateSubtaskArgsSchema>;

export const BroadcastArgsSchema = z.object({
  body: z.unknown(),
});
export type BroadcastArgs = z.infer<typeof BroadcastArgsSchema>;

export const ReportProgressArgsSchema = z.object({
  status: z.string().min(1).max(200),
  percent: z.number().min(0).max(100).optional(),
  artifacts: z.array(z.string()).optional(),
});
export type ReportProgressArgs = z.infer<typeof ReportProgressArgsSchema>;

// =====================================================================
// Conductor-side (extension local MCP) tool schemas
// =====================================================================

export const SearchAgentsArgsSchema = z.object({
  query: z.string().optional(),
  capabilities: z.array(z.string()).optional(),
  limit: z.number().int().positive().max(50).default(10),
});
export type SearchAgentsArgs = z.infer<typeof SearchAgentsArgsSchema>;

export const SpawnAgentArgsSchema = z.object({
  agentVersionId: z.string().uuid(),
  role: z.string().min(1).max(60),
  taskBrief: z.string().min(1).max(4000),
  /** Cloud agent icin repo bilgisi (zorunlu). */
  repos: z
    .array(
      z.object({
        url: z.string().url(),
        ref: z.string().optional(),
      }),
    )
    .min(1),
});
export type SpawnAgentArgs = z.infer<typeof SpawnAgentArgsSchema>;

export const RequestNewAgentArgsSchema = z.object({
  /** Eksik capability'ler veya neden yeni agent gerektigi. */
  reason: z.string().min(1).max(2000),
  suggestedManifest: z.record(z.unknown()).optional(),
});
export type RequestNewAgentArgs = z.infer<typeof RequestNewAgentArgsSchema>;
