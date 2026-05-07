/**
 * Cursor SDK ince adapter'i. Cloud agent spawn ve get gibi islemleri burada
 * tek noktadan yonetiriz, cunku trap'ler:
 *  - cloud spawn'da repos zorunlu (yoksa local'e dusuyor)
 *  - dispose hijyeni sart
 *  - mcpServers resume'da persist edilmiyor
 *  - CursorAgentError vs result.status='error' ayrimini biz handle edecegiz
 */

import { Agent, CursorAgentError, type McpServerConfig } from '@cursor/sdk';

import { OrkestraError } from '@orkestra/shared/errors';

export interface CloudSpawnInput {
  apiKey: string;
  modelId: string;
  systemPromptMessage: string;
  /** name -> McpServerConfig (Cursor SDK 1.0+ format). */
  mcpServers: Record<string, McpServerConfig>;
  repos: Array<{ url: string; ref?: string }>;
  taskBrief: string;
  autoCreatePR?: boolean;
}

export interface CloudSpawnResult {
  agentId: string;
  runId: string;
}

/**
 * Cloud agent spawn. Trap: cloud: { repos } MUTLAKA aciktan verilmeli.
 *
 * SDK'da systemMessage yok; system prompt'u ilk mesajin basina ekliyoruz.
 * (Cursor composer modelleri rol-bazli mesajlari iceride parsliyor; basit
 * "[SYSTEM] ... [USER] ..." formati yeterli.)
 */
export async function spawnCloudAgent(input: CloudSpawnInput): Promise<CloudSpawnResult> {
  if (!input.apiKey) {
    throw new OrkestraError('AGENT_STARTUP_FAILED', 'Cursor API key bos');
  }
  if (input.repos.length === 0) {
    throw new OrkestraError(
      'AGENT_STARTUP_FAILED',
      'cloud agent icin repos zorunlu (SDK trap)',
    );
  }

  let agent: Awaited<ReturnType<typeof Agent.create>> | undefined;
  try {
    agent = await Agent.create({
      apiKey: input.apiKey,
      model: { id: input.modelId },
      cloud: {
        repos: input.repos.map((r) => ({
          url: r.url,
          ...(r.ref !== undefined ? { startingRef: r.ref } : {}),
        })),
        ...(input.autoCreatePR ? { autoCreatePR: true } : {}),
        skipReviewerRequest: true,
      },
      mcpServers: input.mcpServers,
    });

    const composedMessage =
      input.systemPromptMessage.trim().length > 0
        ? `[SYSTEM]\n${input.systemPromptMessage}\n\n[USER]\n${input.taskBrief}`
        : input.taskBrief;

    const run = await agent.send(composedMessage);

    console.info('[cursor] cloud agent spawned', {
      agentId: agent.agentId,
      runId: run.id,
    });

    return { agentId: agent.agentId, runId: run.id };
  } catch (e) {
    if (e instanceof CursorAgentError) {
      throw new OrkestraError('AGENT_STARTUP_FAILED', e.message, {
        retryable: Boolean(e.isRetryable),
        cause: e,
      });
    }
    throw e;
  } finally {
    if (agent) {
      try {
        await agent[Symbol.asyncDispose]();
      } catch (e) {
        console.warn('[cursor] dispose warning', e);
      }
    }
  }
}

export interface CloudRunStatus {
  status: 'starting' | 'running' | 'finished' | 'error' | 'cancelled' | 'unknown';
  result?: unknown;
}

export async function getCloudRun(input: {
  apiKey: string;
  agentId: string;
  runId: string;
}): Promise<CloudRunStatus> {
  try {
    const run = await Agent.getRun(input.runId, {
      runtime: 'cloud',
      agentId: input.agentId,
      apiKey: input.apiKey,
    });

    if (!run.supports('wait')) {
      return { status: 'unknown' };
    }

    const result = await run.wait();
    return {
      status: result.status as CloudRunStatus['status'],
      result: result.result,
    };
  } catch (e) {
    if (e instanceof CursorAgentError) {
      throw new OrkestraError('AGENT_RUN_FAILED', e.message, {
        retryable: Boolean(e.isRetryable),
        cause: e,
      });
    }
    throw e;
  }
}
