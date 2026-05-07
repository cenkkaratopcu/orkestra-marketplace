-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('user', 'publisher', 'admin');

-- CreateEnum
CREATE TYPE "AgentStatus" AS ENUM ('draft', 'pending', 'approved', 'rejected', 'archived');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('active', 'finished', 'cancelled', 'error');

-- CreateEnum
CREATE TYPE "SessionAgentStatus" AS ENUM ('starting', 'running', 'waiting', 'finished', 'error', 'cancelled');

-- CreateEnum
CREATE TYPE "BusMessageKind" AS ENUM ('request', 'response', 'event', 'progress', 'error', 'broadcast');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'user',
    "cursorApiKeyEnc" TEXT,
    "approvedPublisher" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "ownerId" UUID NOT NULL,
    "status" "AgentStatus" NOT NULL DEFAULT 'pending',
    "capabilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "latestVersionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_versions" (
    "id" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "manifestYaml" TEXT NOT NULL,
    "systemPrompt" TEXT NOT NULL,
    "mcpToolsJson" JSONB NOT NULL,
    "rulesMd" TEXT,
    "skillsJson" JSONB NOT NULL DEFAULT '[]',
    "examplesJson" JSONB NOT NULL DEFAULT '[]',
    "ioSchemaJson" JSONB,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" UUID NOT NULL,
    "agentVersionId" UUID NOT NULL,
    "reviewerId" UUID NOT NULL,
    "decision" TEXT NOT NULL,
    "comment" TEXT,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "conductorAgentId" TEXT,
    "conductorRunId" TEXT,
    "status" "SessionStatus" NOT NULL DEFAULT 'active',
    "reposJson" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "metaJson" JSONB,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_agents" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "agentVersionId" UUID NOT NULL,
    "cursorAgentId" TEXT,
    "cursorRunId" TEXT,
    "role" TEXT NOT NULL,
    "status" "SessionAgentStatus" NOT NULL DEFAULT 'starting',
    "busToken" TEXT NOT NULL,
    "lastProgressJson" JSONB,
    "taskBrief" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "session_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bus_messages" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "fromSessionAgentId" UUID,
    "fromLabel" TEXT NOT NULL DEFAULT 'agent',
    "toSessionAgentId" UUID,
    "toLabel" TEXT,
    "kind" "BusMessageKind" NOT NULL,
    "correlationId" TEXT,
    "bodyJson" JSONB NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bus_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "resource" TEXT,
    "detailsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "agents_slug_key" ON "agents"("slug");

-- CreateIndex
CREATE INDEX "agents_status_idx" ON "agents"("status");

-- CreateIndex
CREATE INDEX "agents_capabilities_idx" ON "agents"("capabilities");

-- CreateIndex
CREATE UNIQUE INDEX "agent_versions_agentId_version_key" ON "agent_versions"("agentId", "version");

-- CreateIndex
CREATE INDEX "sessions_userId_status_idx" ON "sessions"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "session_agents_busToken_key" ON "session_agents"("busToken");

-- CreateIndex
CREATE INDEX "session_agents_sessionId_status_idx" ON "session_agents"("sessionId", "status");

-- CreateIndex
CREATE INDEX "bus_messages_sessionId_toSessionAgentId_consumedAt_createdA_idx" ON "bus_messages"("sessionId", "toSessionAgentId", "consumedAt", "createdAt");

-- CreateIndex
CREATE INDEX "bus_messages_sessionId_correlationId_idx" ON "bus_messages"("sessionId", "correlationId");

-- CreateIndex
CREATE INDEX "audit_logs_action_createdAt_idx" ON "audit_logs"("action", "createdAt");

-- AddForeignKey
ALTER TABLE "agents" ADD CONSTRAINT "agents_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agents" ADD CONSTRAINT "agents_latestVersionId_fkey" FOREIGN KEY ("latestVersionId") REFERENCES "agent_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_versions" ADD CONSTRAINT "agent_versions_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_agentVersionId_fkey" FOREIGN KEY ("agentVersionId") REFERENCES "agent_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_agents" ADD CONSTRAINT "session_agents_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_agents" ADD CONSTRAINT "session_agents_agentVersionId_fkey" FOREIGN KEY ("agentVersionId") REFERENCES "agent_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bus_messages" ADD CONSTRAINT "bus_messages_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bus_messages" ADD CONSTRAINT "bus_messages_fromSessionAgentId_fkey" FOREIGN KEY ("fromSessionAgentId") REFERENCES "session_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bus_messages" ADD CONSTRAINT "bus_messages_toSessionAgentId_fkey" FOREIGN KEY ("toSessionAgentId") REFERENCES "session_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
