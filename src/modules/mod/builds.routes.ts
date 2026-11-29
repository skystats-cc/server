import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireStaff } from '../staff/staff.access.js';
import { buildsService, MAX_JAR_BYTES } from './builds.js';

const idParams = z.object({ id: z.string().uuid() });
const uploadQuery = z.object({
  version: z.string().min(1).max(32),
  minecraft: z.string().min(1).max(32),
  channel: z.enum(['release', 'beta']).default('release'),
  notes: z.string().max(1000).optional(),
  filename: z.string().max(120).optional(),
});

export const buildsRoutes: FastifyPluginAsync = async (app) => {
  // Public: what the download page lists, and the jar itself
  app.get('/v1/mod/builds', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=60');
    return { builds: await buildsService.list() };
  });

  app.get('/v1/mod/builds/:id/download', async (req, reply) => {
    const { row, data } = await buildsService.download(idParams.parse(req.params).id);
    return reply
      .header('content-type', 'application/java-archive')
      .header('content-disposition', `attachment; filename="${row.filename}"`)
      .header('x-content-sha256', row.sha256)
      .send(data);
  });

  // Staff: send the jar as the raw request body, details in the query string
  await app.register(async (staff) => {
    staff.addHook('preHandler', requireStaff);
    staff.addContentTypeParser(['application/java-archive', 'application/octet-stream'], { parseAs: 'buffer', bodyLimit: MAX_JAR_BYTES }, (_req, body, done) => done(null, body));

    staff.put('/v1/staff/mod/builds', { bodyLimit: MAX_JAR_BYTES, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
      const q = uploadQuery.parse(req.query);
      const build = await buildsService.upload(req.auth!.accountId, { version: q.version, minecraftVersion: q.minecraft, channel: q.channel, notes: q.notes, filename: q.filename }, req.body as Buffer);
      return reply.code(201).send(build);
    });

    staff.delete('/v1/staff/mod/builds/:id', async (req, reply) => {
      await buildsService.remove(req.auth!.accountId, idParams.parse(req.params).id);
      return reply.code(204).send();
    });
  });
};
