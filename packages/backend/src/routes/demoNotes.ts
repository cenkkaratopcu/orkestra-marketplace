import type { FastifyPluginAsync } from 'fastify';

import {
  CreateDemoNoteRequestSchema,
  type DemoNote,
  type DemoNotesListResponse,
} from '@orkestra/shared/api';

import { getPrisma } from '../db.js';

function toDto(row: { id: string; title: string; body: string; createdAt: Date }): DemoNote {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Ornek REST: JWT ile korunur (admin oturumu). Prefix /api/v1/demo-notes */
export const demoNoteRoutes: FastifyPluginAsync = async (app) => {
  app.register(
    async (scoped) => {
      scoped.addHook('preHandler', app.requireAppAuth);

      scoped.get<{ Reply: DemoNotesListResponse }>('/', async (): Promise<DemoNotesListResponse> => {
        const prisma = getPrisma();
        const rows = await prisma.demoNote.findMany({
          orderBy: { createdAt: 'desc' },
          take: 200,
        });
        return { items: rows.map(toDto) };
      });

      scoped.post<{ Body: unknown; Reply: DemoNote }>('/', async (req): Promise<DemoNote> => {
        const body = CreateDemoNoteRequestSchema.parse(req.body);
        const prisma = getPrisma();
        const row = await prisma.demoNote.create({
          data: { title: body.title, body: body.body ?? '' },
        });
        return toDto(row);
      });
    },
    { prefix: '/api/v1/demo-notes' },
  );
};
