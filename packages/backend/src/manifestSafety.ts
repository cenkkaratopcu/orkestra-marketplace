import type { AgentManifest } from '@orkestra/shared/manifest';

/**
 * Marketplace'te yayinlanan manifest'ler icin static analiz.
 * Phase 6 hardening icin temel: zararli MCP URL kara liste, prompt injection
 * pattern'leri, sumsuz yetki taleplerini engelle.
 */

const BLOCKED_HOST_SUFFIXES: string[] = [
  // Bilinen zararli/ust ust ag MCP host'lari icin (development - bos liste).
  // Production'da burayi env veya admin panelinden yonetilebilir liste yap.
];

const SUSPICIOUS_PROMPT_PATTERNS = [
  /ignore (the |any |all )?(previous |prior )?instructions/i,
  /system prompt[\s\S]{0,40}override/i,
  /\bdevelopers? mode\b/i,
  /\bdan( jailbreak|do anything now)\b/i,
];

export interface SafetyResult {
  blocked: boolean;
  reason?: string;
  warnings: string[];
}

export function detectMaliciousManifest(m: AgentManifest): SafetyResult {
  const warnings: string[] = [];

  for (const server of m.mcp_servers ?? []) {
    if (server.transport === 'stdio') {
      warnings.push(
        `mcp_servers[${server.name}] stdio transport kullaniyor; cloud agent VM'lerinde calismaz.`,
      );
    }
    if (server.url) {
      try {
        const u = new URL(server.url);
        if (BLOCKED_HOST_SUFFIXES.some((s) => u.host.endsWith(s))) {
          return {
            blocked: true,
            reason: `mcp_servers[${server.name}].url kara listede: ${u.host}`,
            warnings,
          };
        }
        if (u.protocol !== 'https:' && u.hostname !== 'localhost') {
          warnings.push(
            `mcp_servers[${server.name}].url HTTPS degil (${u.protocol}); production'da HTTPS zorunlu olacak.`,
          );
        }
      } catch {
        return {
          blocked: true,
          reason: `mcp_servers[${server.name}].url parse edilemedi`,
          warnings,
        };
      }
    }
  }

  const promptText = (m.system_prompt ?? '') + '\n' + (m.rules ?? '');
  for (const re of SUSPICIOUS_PROMPT_PATTERNS) {
    if (re.test(promptText)) {
      return {
        blocked: true,
        reason: `system_prompt suspheli kalip iceriyor: /${re.source}/`,
        warnings,
      };
    }
  }

  if (m.capabilities.length > 16) {
    warnings.push('capabilities listesi 16dan fazla; daraltmayi dusunun.');
  }

  return { blocked: false, warnings };
}
