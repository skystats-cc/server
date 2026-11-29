import type { FastifyPluginAsync } from 'fastify';
import { setSessionCookie } from '../../http/auth.js';
import { devLoginEnabled } from '../../lib/config.js';
import { AppError } from '../../lib/errors.js';
import { accountsService } from '../accounts/accounts.service.js';
import { entitlementsRepo } from '../entitlements/entitlements.repo.js';
import { DEV_USERNAME, DEV_UUID, isLoopback } from './dev.js';

const HUNDRED_YEARS = 100 * 365 * 86_400_000;

/** Registered only when devLoginEnabled(). The run-local script opens /v1/dev/login. */
export const devRoutes: FastifyPluginAsync = async (app) => {
  if (!devLoginEnabled()) return;
  app.log.warn('DEV_LOGIN is on: /v1/dev/login signs anyone on this machine in as the dev account');

  app.get('/v1/dev/login', async (req, reply) => {
    if (!isLoopback(req.socket.remoteAddress) || req.headers['cf-connecting-ip'] !== undefined) {
      throw new AppError(404, 'not_found', `No route for GET ${req.url}`);
    }
    const account = await accountsService.loginMinecraft(DEV_UUID, DEV_USERNAME);
    // Max for life, with no Stripe behind it ('comp' is the admin-comp status effectiveTier understands)
    await entitlementsRepo.upsert(account.id, { tier: 'max', status: 'comp', currentPeriodEnd: new Date(Date.now() + HUNDRED_YEARS) });
    const session = await accountsService.issueSession(account.id, 'web', req.headers['user-agent']);
    setSessionCookie(reply, session.token);
    return reply.redirect('/');
  });
};
