import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../http/auth.js';
import { audit } from '../audit/audit.repo.js';
import { platformRepo } from '../platform/platform.repo.js';
import { platformService } from '../platform/platform.service.js';
import { isStaff, requireStaff } from './staff.access.js';
import { startHostSampler } from './hostStats.js';
import { staffService } from './staff.service.js';

const accountParams = z.object({ accountId: z.string().uuid() });
const strict = { rateLimit: { max: 60, timeWindow: '1 minute' } };

export const staffRoutes: FastifyPluginAsync = async (app) => {
  // Keeps an hour of CPU/memory/load readings for the staff Server tab
  startHostSampler();

  // Public: banners for everyone
  app.get('/v1/announcements', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=60');
    return { announcements: await staffService.active() };
  });

  // Does this signed-in player see the staff panel? (never errors)
  app.get('/v1/me/staff', { preHandler: requireAuth('web') }, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return { staff: await isStaff(req.auth!.accountId) };
  });

  // Everything below: web session + Discord staff role, checked on every request, audit-logged
  await app.register(async (staff) => {
    staff.addHook('preHandler', requireStaff);
    staff.addHook('onSend', async (_req, reply) => {
      reply.header('cache-control', 'no-store');
    });

    staff.get('/v1/staff/overview', { config: strict }, async () => staffService.overview());

    staff.get('/v1/staff/trends', { config: strict }, async (req) => {
      const { range } = z.object({ range: z.coerce.number().int().default(30) }).parse(req.query);
      return staffService.trends(range);
    });

    staff.get('/v1/staff/users', { config: strict }, async (req) => {
      const { q } = z.object({ q: z.string().trim().min(2).max(40) }).parse(req.query);
      return { users: await staffService.searchUsers(q) };
    });
    staff.get('/v1/staff/users/:accountId', { config: strict }, async (req) => staffService.user(req.auth!.accountId, accountParams.parse(req.params).accountId));
    staff.post('/v1/staff/users/:accountId/membership', { config: strict }, async (req) => {
      const { accountId } = accountParams.parse(req.params);
      const { tier, days } = z.object({ tier: z.enum(['free', 'pro', 'max']), days: z.number().int().min(1).max(366).default(30) }).strict().parse(req.body ?? {});
      return staffService.setMembership(req.auth!.accountId, accountId, tier, days);
    });
    staff.post('/v1/staff/users/:accountId/ban', { config: strict }, async (req, reply) => {
      const { accountId } = accountParams.parse(req.params);
      const { banned, reason } = z.object({ banned: z.boolean(), reason: z.string().trim().min(3).max(200) }).strict().parse(req.body ?? {});
      await staffService.setBan(req.auth!.accountId, accountId, banned, reason);
      return reply.code(204).send();
    });

    staff.get('/v1/staff/announcements', async () => ({ announcements: await staffService.listAnnouncements() }));
    staff.post('/v1/staff/announcements', { config: strict }, async (req, reply) => {
      const body = z
        .object({ message: z.string().trim().min(3).max(300), level: z.enum(['info', 'warning', 'critical']).default('info'), hours: z.number().int().min(1).max(24 * 30).nullable().default(null) })
        .strict()
        .parse(req.body ?? {});
      return reply.code(201).send(await staffService.createAnnouncement(req.auth!.accountId, body));
    });
    staff.delete('/v1/staff/announcements/:id', async (req, reply) => {
      await staffService.endAnnouncement(req.auth!.accountId, z.object({ id: z.string().uuid() }).parse(req.params).id);
      return reply.code(204).send();
    });

    staff.get('/v1/staff/db', async () => ({ tables: await staffService.tables() }));
    staff.get('/v1/staff/db/:table', { config: strict }, async (req) => {
      const { table } = z.object({ table: z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/) }).parse(req.params);
      const q = z
        .object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
          offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
          orderBy: z.string().max(63).optional(),
          desc: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
          column: z.string().max(63).optional(),
          value: z.string().max(200).optional(),
        })
        .parse(req.query);
      return staffService.rows(req.auth!.accountId, table, q);
    });

    staff.get('/v1/staff/flags', async () => ({ flags: await platformRepo.flags() }));
    staff.put('/v1/staff/flags/:key', { config: strict }, async (req) => {
      const { key } = z.object({ key: z.string().regex(/^[a-z0-9.-]{2,48}$/) }).parse(req.params);
      const body = z
        .object({ enabled: z.boolean(), minTier: z.enum(['free', 'pro', 'max']).nullable().optional(), rolloutPercent: z.number().int().min(0).max(100).optional(), description: z.string().max(200).nullable().optional() })
        .strict()
        .parse(req.body ?? {});
      await platformRepo.setFlag(key, body);
      await audit.log('staff', 'staff.flag_set', null, { by: req.auth!.accountId, key, ...body });
      return { flags: await platformRepo.flags() };
    });
    staff.get('/v1/staff/jobs', async () => ({ jobs: await platformService.jobHealth() }));
    staff.get('/v1/staff/server', async () => staffService.server());
  });
};
