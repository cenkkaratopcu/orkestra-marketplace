import { z } from 'zod';
import YAML from 'yaml';

/**
 * Agent manifest schema (rich format).
 * Bu schema marketplace'e publish edilen her agentin yapisidir.
 * Backend POST /agents bu schema'yi dogrulayip 'pending' status ile yazar.
 */

export const ModelConfigSchema = z.object({
  id: z.string().min(1),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().positive().optional(),
});
export type ModelConfig = z.infer<typeof ModelConfigSchema>;

export const McpServerConfigSchema = z.object({
  name: z.string().min(1),
  /**
   * 'orchestra-bus' isimli server backend tarafindan otomatik enjekte edilir;
   * publisher manifestte belirtirse override edilmez (sadece isim eslestirme).
   */
  url: z.string().url().optional(),
  /** Cloud agentlar stdio MCP'yi kullanamaz; bu sadece manifest validation icin uyari amaclidir. */
  transport: z.enum(['http', 'stdio']).default('http'),
  headers: z.record(z.string()).optional(),
});
export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;

export const ExampleSchema = z.object({
  input: z.string().min(1),
  expected_behavior: z.string().optional(),
  expected_artifacts: z.array(z.string()).optional(),
});
export type Example = z.infer<typeof ExampleSchema>;

export const SkillRefSchema = z.object({
  path: z.string().min(1),
  description: z.string().optional(),
});
export type SkillRef = z.infer<typeof SkillRefSchema>;

export const IoSchemaSchema = z
  .object({
    input: z.record(z.unknown()).optional(),
    output: z.record(z.unknown()).optional(),
  })
  .strict();
export type IoSchema = z.infer<typeof IoSchemaSchema>;

export const AgentManifestSchema = z
  .object({
    /** kebab-case unique slug */
    name: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, 'must be kebab-case'),
    /** human readable */
    display_name: z.string().min(1).max(120).optional(),
    version: z
      .string()
      .regex(/^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/i, 'must be semver'),
    description: z.string().min(10).max(2000),
    author: z.string().min(1).max(120).optional(),
    license: z.string().max(60).optional(),
    capabilities: z.array(z.string().min(1)).min(1).max(32),
    tags: z.array(z.string().min(1)).max(32).optional(),
    model: ModelConfigSchema,
    /** Inline system prompt (one of system_prompt or system_prompt_path required) */
    system_prompt: z.string().min(20).optional(),
    system_prompt_path: z.string().min(1).optional(),
    mcp_servers: z.array(McpServerConfigSchema).default([]),
    rules: z.string().optional(),
    rules_path: z.string().optional(),
    skills: z.array(SkillRefSchema).default([]),
    examples: z.array(ExampleSchema).default([]),
    io_schema: IoSchemaSchema.optional(),
    /** Bu agentin baska hangi agentlar ile birlikte calismasi onerilir (slug listesi). */
    cooperates_with: z.array(z.string()).optional(),
    /** Onaylanmadan once admin yorumu icin minimum runtime (saniye). */
    runtime_hints: z
      .object({
        timeoutSec: z.number().int().positive().max(60 * 60 * 6).optional(),
        concurrency: z.number().int().positive().max(8).optional(),
      })
      .optional(),
  })
  .superRefine((m, ctx) => {
    if (!m.system_prompt && !m.system_prompt_path) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['system_prompt'],
        message: 'system_prompt veya system_prompt_path bulunmali',
      });
    }
  });

export type AgentManifest = z.infer<typeof AgentManifestSchema>;

export interface ParsedAgentManifest {
  manifest: AgentManifest;
  rawYaml: string;
}

/** Parses a manifest YAML string and validates. Throws on invalid. */
export function parseAgentManifest(yamlText: string): ParsedAgentManifest {
  const parsed = YAML.parse(yamlText);
  const manifest = AgentManifestSchema.parse(parsed);
  return { manifest, rawYaml: yamlText };
}

/** Soft validation - returns either ok or zod error issues. */
export function safeParseAgentManifest(
  yamlText: string,
):
  | { ok: true; data: ParsedAgentManifest }
  | { ok: false; issues: z.ZodIssue[]; message: string } {
  let parsed: unknown;
  try {
    parsed = YAML.parse(yamlText);
  } catch (e) {
    return {
      ok: false,
      issues: [],
      message: `YAML parse hatasi: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  const result = AgentManifestSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues,
      message: result.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    };
  }
  return { ok: true, data: { manifest: result.data, rawYaml: yamlText } };
}

/** Convenience: serialize an in-memory manifest back to YAML. */
export function stringifyAgentManifest(manifest: AgentManifest): string {
  return YAML.stringify(manifest);
}
