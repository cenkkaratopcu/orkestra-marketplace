import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { OrkestraError } from '@orkestra/shared/errors';

export type UserRole = 'user' | 'publisher' | 'admin';

export interface AppJwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  /** Distinguishes app login JWT from bus token JWT. */
  kind: 'app';
}

export interface BusJwtPayload {
  sub: string;
  sessionId: string;
  sessionAgentId: string;
  agentSlug: string;
  kind: 'bus';
}

declare module 'fastify' {
  interface FastifyRequest {
    appUser?: AppJwtPayload;
    busAgent?: BusJwtPayload;
  }
  interface FastifyInstance {
    requireAppAuth: typeof requireAppAuth;
    requireBusAuth: typeof requireBusAuth;
    requireRole: typeof requireRole;
  }
}

export async function requireAppAuth(
  req: FastifyRequest,
  _reply: FastifyReply,
): Promise<void> {
  try {
    const decoded = (await req.jwtVerify()) as AppJwtPayload | BusJwtPayload;
    if (decoded.kind !== 'app') {
      throw new OrkestraError('AUTH_REQUIRED', 'app token gerekli');
    }
    req.appUser = decoded;
  } catch (e) {
    if (e instanceof OrkestraError) throw e;
    throw new OrkestraError('AUTH_REQUIRED', 'gecerli bir token gerekli', { cause: e });
  }
}

export async function requireBusAuth(
  req: FastifyRequest,
  _reply: FastifyReply,
): Promise<void> {
  try {
    const decoded = (await req.jwtVerify()) as AppJwtPayload | BusJwtPayload;
    if (decoded.kind !== 'bus') {
      throw new OrkestraError('BUS_UNAUTHORIZED', 'bus token gerekli');
    }
    req.busAgent = decoded;
  } catch (e) {
    if (e instanceof OrkestraError) throw e;
    throw new OrkestraError('BUS_UNAUTHORIZED', 'gecerli bir bus token gerekli', { cause: e });
  }
}

export function requireRole(...allowed: UserRole[]) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    if (!req.appUser) {
      throw new OrkestraError('AUTH_REQUIRED', 'auth gerekli');
    }
    if (!allowed.includes(req.appUser.role)) {
      throw new OrkestraError(
        'FORBIDDEN',
        `bu islem icin rol gerekli: ${allowed.join(', ')}`,
      );
    }
  };
}

/**
 * Decorator hookup. Call once during boot after @fastify/jwt is registered.
 */
export function attachAuthDecorators(app: FastifyInstance): void {
  app.decorate('requireAppAuth', requireAppAuth);
  app.decorate('requireBusAuth', requireBusAuth);
  app.decorate('requireRole', requireRole);
}
