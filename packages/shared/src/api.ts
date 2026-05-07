import { z } from 'zod';
import { AgentManifestSchema } from './manifest.js';

/**
 * Backend REST API icin tip / dogrulama sozlesmeleri.
 * Hem backend (Fastify route handler) hem extension/admin (client) bu schema'lari kullanir.
 */

// ----- Auth -----

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  /** Cursor API key; backend dogrulayip user kaydini olusturur/gunceller. */
  cursorApiKey: z.string().min(20),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const LoginResponseSchema = z.object({
  token: z.string(),
  user: z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    role: z.enum(['user', 'publisher', 'admin']),
  }),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

// ----- Agents -----

export const AgentSummarySchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  capabilities: z.array(z.string()),
  tags: z.array(z.string()).default([]),
  status: z.enum(['draft', 'pending', 'approved', 'rejected', 'archived']),
  ownerId: z.string().uuid(),
  ownerEmail: z.string().email().optional(),
  latestVersionId: z.string().uuid().nullable(),
  latestVersion: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type AgentSummary = z.infer<typeof AgentSummarySchema>;

export const AgentDetailSchema = AgentSummarySchema.extend({
  manifest: AgentManifestSchema,
  versions: z.array(
    z.object({
      id: z.string().uuid(),
      version: z.string(),
      createdAt: z.string().datetime(),
      approved: z.boolean(),
    }),
  ),
});
export type AgentDetail = z.infer<typeof AgentDetailSchema>;

export const SearchAgentsQuerySchema = z.object({
  q: z.string().optional(),
  capability: z.string().optional(),
  tag: z.string().optional(),
  status: z.enum(['draft', 'pending', 'approved', 'rejected', 'archived']).optional(),
  limit: z.coerce.number().int().positive().max(500).default(20),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type SearchAgentsQuery = z.infer<typeof SearchAgentsQuerySchema>;

export const SearchAgentsResponseSchema = z.object({
  items: z.array(AgentSummarySchema),
  total: z.number().int().nonnegative(),
});
export type SearchAgentsResponse = z.infer<typeof SearchAgentsResponseSchema>;

export const PublishAgentRequestSchema = z.object({
  manifestYaml: z.string().min(20).max(200_000),
});
export type PublishAgentRequest = z.infer<typeof PublishAgentRequestSchema>;

export const PublishAgentResponseSchema = z.object({
  agentId: z.string().uuid(),
  versionId: z.string().uuid(),
  status: z.enum(['pending', 'approved']),
});
export type PublishAgentResponse = z.infer<typeof PublishAgentResponseSchema>;

export const ApprovalDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().max(2000).optional(),
});
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;

// ----- Sessions -----

export const CreateSessionRequestSchema = z.object({
  /** Kullanicinin gorev brief'i; conductor agent'a ilk mesaj olarak gider. */
  taskBrief: z.string().min(1).max(8000).optional(),
  /** Calisilacak repo bilgisi (cloud agent spawn'lari icin gerekli). */
  repos: z
    .array(
      z.object({
        url: z.string().url(),
        ref: z.string().optional(),
      }),
    )
    .optional(),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export const CreateSessionResponseSchema = z.object({
  sessionId: z.string().uuid(),
  conductorBusToken: z.string(),
  busUrl: z.string().url(),
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>;

// ----- Demo notes (ornek REST CRUD) -----

export const DemoNoteSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  body: z.string(),
  createdAt: z.string().datetime(),
});
export type DemoNote = z.infer<typeof DemoNoteSchema>;

export const DemoNotesListResponseSchema = z.object({
  items: z.array(DemoNoteSchema),
});
export type DemoNotesListResponse = z.infer<typeof DemoNotesListResponseSchema>;

export const CreateDemoNoteRequestSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().max(8000).optional().default(''),
});
export type CreateDemoNoteRequest = z.infer<typeof CreateDemoNoteRequestSchema>;

export const SpawnAgentRequestSchema = z.object({
  agentVersionId: z.string().uuid(),
  role: z.string().min(1).max(60),
  taskBrief: z.string().min(1).max(4000),
  repos: z
    .array(
      z.object({
        url: z.string().url(),
        ref: z.string().optional(),
      }),
    )
    .min(1),
});
export type SpawnAgentRequest = z.infer<typeof SpawnAgentRequestSchema>;

export const SpawnAgentResponseSchema = z.object({
  sessionAgentId: z.string().uuid(),
  cursorAgentId: z.string(),
  cursorRunId: z.string(),
  status: z.enum(['starting', 'running', 'finished', 'error']),
});
export type SpawnAgentResponse = z.infer<typeof SpawnAgentResponseSchema>;

export const SessionAgentStatusSchema = z.object({
  id: z.string().uuid(),
  agentSlug: z.string(),
  role: z.string(),
  status: z.enum(['starting', 'running', 'waiting', 'finished', 'error', 'cancelled']),
  cursorAgentId: z.string().nullable(),
  cursorRunId: z.string().nullable(),
  lastProgress: z
    .object({
      status: z.string(),
      percent: z.number().nullable(),
      at: z.string().datetime(),
    })
    .nullable()
    .optional(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
});
export type SessionAgentStatus = z.infer<typeof SessionAgentStatusSchema>;

export const SessionTimelineEventSchema = z.union([
  z.object({
    type: z.literal('message'),
    at: z.string().datetime(),
    from: z.string(),
    to: z.string(),
    kind: z.string(),
    body: z.unknown(),
  }),
  z.object({
    type: z.literal('agent_status'),
    at: z.string().datetime(),
    sessionAgentId: z.string().uuid(),
    status: z.string(),
  }),
]);
export type SessionTimelineEvent = z.infer<typeof SessionTimelineEventSchema>;

// ----- WS push events (server -> extension) -----

export const WsServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('agent_spawned'),
    sessionAgentId: z.string().uuid(),
    agentSlug: z.string(),
    role: z.string(),
  }),
  z.object({
    type: z.literal('agent_status'),
    sessionAgentId: z.string().uuid(),
    status: z.string(),
  }),
  z.object({
    type: z.literal('bus_message'),
    message: z.unknown(),
  }),
  z.object({
    type: z.literal('progress'),
    sessionAgentId: z.string().uuid(),
    status: z.string(),
    percent: z.number().nullable().optional(),
  }),
  z.object({
    type: z.literal('error'),
    message: z.string(),
    sessionAgentId: z.string().uuid().optional(),
  }),
]);
export type WsServerEvent = z.infer<typeof WsServerEventSchema>;
