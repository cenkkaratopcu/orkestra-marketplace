import { PrismaClient } from '@prisma/client';

let cached: PrismaClient | undefined;

export function getPrisma(): PrismaClient {
  if (!cached) {
    cached = new PrismaClient({
      log:
        process.env['NODE_ENV'] === 'production'
          ? ['warn', 'error']
          : ['query', 'warn', 'error'],
    });
  }
  return cached;
}

export async function disconnectPrisma(): Promise<void> {
  if (cached) await cached.$disconnect();
}
