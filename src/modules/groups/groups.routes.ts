import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../http/auth.js';
import { groupsService } from './groups.service.js';

const web = requireAuth(['web', 'bot']);
const id = z.object({ id: z.string().uuid() });
const groupName = z.string().trim().min(1).max(40);

export const groupsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/v1/groups', { preHandler: web }, async (req) => groupsService.list(req.auth!.accountId));
  app.post('/v1/groups', { preHandler: web, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    const { name } = z.object({ name: groupName }).strict().parse(req.body ?? {});
    return reply.code(201).send(await groupsService.create(req.auth!.accountId, name));
  });
  app.post('/v1/groups/join', { preHandler: web, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req) => {
    const { code } = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{8,32}$/) }).strict().parse(req.body ?? {});
    return groupsService.join(req.auth!.accountId, code);
  });
  app.patch('/v1/groups/:id', { preHandler: web }, async (req) => {
    const body = z.object({ name: groupName.optional(), resetInvite: z.boolean().optional() }).strict().parse(req.body ?? {});
    return groupsService.update(req.auth!.accountId, id.parse(req.params).id, body);
  });
  app.delete('/v1/groups/:id', { preHandler: web }, async (req, reply) => {
    await groupsService.remove(req.auth!.accountId, id.parse(req.params).id);
    return reply.code(204).send();
  });
  app.delete('/v1/groups/:id/members/me', { preHandler: web }, async (req, reply) => {
    await groupsService.leave(req.auth!.accountId, id.parse(req.params).id);
    return reply.code(204).send();
  });
  app.get('/v1/groups/:id/leaderboard', { preHandler: web }, async (req) => {
    const { board } = z.object({ board: z.enum(['today', 'week', 'networth']).default('today') }).parse(req.query);
    return groupsService.leaderboard(req.auth!.accountId, id.parse(req.params).id, board);
  });
  app.get('/v1/groups/:id/compare/:uuid', { preHandler: web }, async (req) => {
    const p = z.object({ id: z.string().uuid(), uuid: z.string().regex(/^[0-9a-f]{32}$/) }).parse(req.params);
    const { days } = z.object({ days: z.coerce.number().int().refine((d) => [7, 30, 365].includes(d)).default(7) }).parse(req.query);
    return groupsService.compare(req.auth!.accountId, p.id, p.uuid, days);
  });
};
