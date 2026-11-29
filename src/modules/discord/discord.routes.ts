import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireBot, setSessionCookie } from '../../http/auth.js';
import { cookieSecure } from '../../lib/config.js';
import { signupService } from './signup.js';
import { discordService } from './discord.service.js';

const STATE_COOKIE = 'ss_oauth';
const startQuery = z.object({ mode: z.enum(['login', 'link']).default('login') });
const callbackQuery = z.object({ code: z.string().max(200).optional(), state: z.string().max(100).optional(), error: z.string().max(100).optional() });
const switchBody = z.object({ uuid: z.string().regex(/^[0-9a-f]{32}$/) }).strict();
const snowflake = z.object({ discordId: z.string().regex(/^\d{17,20}$/) });
const strict = { rateLimit: { max: 20, timeWindow: '1 minute' } };

export const discordRoutes: FastifyPluginAsync = async (app) => {
  // Browser navigates here; we redirect to Discord.
  app.get('/v1/auth/discord/start', { config: strict }, async (req, reply) => {
    const { mode } = startQuery.parse(req.query);
    const accountId = req.auth?.kind === 'web' ? req.auth.accountId : null;
    const { url, state } = await discordService.start(mode, accountId);
    reply.setCookie(STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', secure: cookieSecure, path: '/v1/auth/discord', maxAge: 600 });
    return reply.redirect(url);
  });

  app.get('/v1/auth/discord/callback', { config: strict }, async (req, reply) => {
    const q = callbackQuery.parse(req.query);
    const result = await discordService.callback(q, req.cookies[STATE_COOKIE], req.headers['user-agent']);
    reply.clearCookie(STATE_COOKIE, { path: '/v1/auth/discord' });
    if (result.session) {
      setSessionCookie(reply, result.session.token);
      signupService.clearCookie(reply);
    }
    if ('pendingToken' in result && result.pendingToken) signupService.setCookie(reply, result.pendingToken);
    return reply.redirect(result.redirect);
  });

  // Signed up with Discord but Minecraft isn't paired yet
  app.get('/v1/auth/pending', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const p = await signupService.fromRequest(req);
    if (!p) return reply.code(401).send({ error: 'unauthorized', message: 'No Discord sign-up in progress' });
    return { discordId: p.discordId, discordUsername: p.discordUsername, createdAt: p.createdAt, expiresAt: p.expiresAt };
  });

  // Sign out of the sign-up: deletes it (it only holds the Discord id and name)
  app.delete('/v1/auth/pending', async (req, reply) => {
    const p = await signupService.fromRequest(req);
    if (p) await signupService.remove(p.id);
    signupService.clearCookie(reply);
    return reply.code(204).send();
  });

  app.get('/v1/me/discord', { preHandler: requireAuth(['web', 'bot']) }, async (req) => discordService.status(req.auth!.accountId));

  // ?all=true disconnects Discord from every Minecraft account on it, not just this one
  app.delete('/v1/me/discord', { preHandler: requireAuth('web') }, async (req, reply) => {
    const { all } = z.object({ all: z.enum(['true', 'false']).default('false') }).parse(req.query);
    if (all === 'true') await discordService.unlinkAll(req.auth!.accountId);
    else await discordService.unlink(req.auth!.accountId);
    return reply.code(204).send();
  });

  app.get('/v1/me/accounts', { preHandler: requireAuth(['web', 'bot']) }, async (req) => ({
    accounts: await discordService.siblings(req.auth!.accountId),
  }));

  app.delete('/v1/me/accounts/:uuid', { preHandler: requireAuth('web'), config: strict }, async (req, reply) => {
    const { uuid } = switchBody.parse(req.params);
    await discordService.removeSibling(req.auth!.accountId, uuid);
    return reply.code(204).send();
  });

  app.post('/v1/me/switch', { preHandler: requireAuth('web'), config: strict }, async (req, reply) => {
    const { uuid } = switchBody.parse(req.body ?? {});
    // The route sets the new cookie; return the account the browser is now signed in as
    const session = await discordService.switchTo(req.auth!.accountId, req.auth!.sessionId, uuid, req.headers['user-agent']);
    setSessionCookie(reply, session.token);
    return { switched: true };
  });

  // ---- bot only ----
  app.get('/v1/bot/whois/:discordId', { preHandler: requireBot }, async (req) => discordService.whois(snowflake.parse(req.params).discordId));
  app.get('/v1/bot/role-sync', { preHandler: requireBot }, async () => discordService.roleSync());
};
