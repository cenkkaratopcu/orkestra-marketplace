import { z } from 'zod';

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 chars'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  BUS_TOKEN_EXPIRES_IN: z.string().default('24h'),
  CURSOR_API_KEY: z.string().optional().default(''),
  USER_KEY_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex chars (32 bytes)'),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:5173'),
  PUBLIC_BACKEND_URL: z.string().url().default('http://localhost:4000'),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  RATE_LIMIT_WINDOW: z.string().default('1 minute'),
});

export type AppConfig = z.infer<typeof ConfigSchema> & {
  corsOrigins: string[];
};

let cached: AppConfig | undefined;

export function loadConfig(): AppConfig {
  if (cached) return cached;
  const parsed = ConfigSchema.parse(process.env);
  cached = {
    ...parsed,
    corsOrigins: parsed.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
  return cached;
}
