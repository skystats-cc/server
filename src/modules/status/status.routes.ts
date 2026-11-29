import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { probeService, RANGES } from './probe.js';
import { statusService } from './status.service.js';

export const statusRoutes: FastifyPluginAsync = async (app) => {
  // Powers the "is SkyBlock down?" topbar and the bot's /status
  app.get('/v1/status', async () => statusService.get());

  // Public API response time for the status page: probed by the worker, kept for 7 days
  app.get('/v1/api/latency', async (req, reply) => {
    const { range } = z.object({ range: z.enum(RANGES).default('1h') }).parse(req.query);
    reply.header('cache-control', 'public, max-age=30');
    return probeService.series(range);
  });
};
