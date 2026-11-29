import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../http/auth.js';
import { guildService } from './guild.service.js';

export const guildDashboardRoutes: FastifyPluginAsync = async (app) => {
  app.get('/v1/me/guild', { preHandler: requireAuth(['web', 'bot']), config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { days } = z.object({ days: z.coerce.number().int().refine((d) => [7, 30, 365].includes(d)).default(7) }).parse(req.query);
    return guildService.mine(req.auth!.accountId, req.auth!.playerUuid, days);
  });
  app.post('/v1/billing/guild-unlock', { preHandler: requireAuth('web'), config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req) => {
    const { guildId } = z.object({ guildId: z.string().regex(/^[0-9a-f]{24}$/) }).strict().parse(req.body ?? {});
    return guildService.unlockCheckout(req.auth!.accountId, req.auth!.playerUuid, guildId);
  });
};
