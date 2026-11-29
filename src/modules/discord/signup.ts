import { eq, lt } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { db } from '../../db/client.js';
import { discordSignups } from '../../db/schema.js';
import { cookieSecure } from '../../lib/config.js';
import { newToken, sha256 } from '../../lib/ids.js';

/**
 * "Signed up with Discord, Minecraft not paired yet". A SkyStats account is a Minecraft account, so
 * until the player pairs one this is only a placeholder: the Discord id and name, held for at most
 * 30 days, in its own HttpOnly cookie. Pairing on the website turns it into a real account.
 */
export const PENDING_COOKIE = 'ss_pending';
const DAYS = 30;

export const signupService = {
  /** Create or refresh the sign-up for this Discord user; returns the cookie token */
  async start(discord: { id: string; username: string | null; name?: string | null; avatar?: string | null }) {
    const token = newToken('ssp');
    const values = { discordUsername: discord.username, discordName: discord.name ?? null, discordAvatar: discord.avatar ?? null, tokenHash: sha256(token), expiresAt: new Date(Date.now() + DAYS * 86_400_000) };
    await db
      .insert(discordSignups)
      .values({ discordId: discord.id, ...values })
      .onConflictDoUpdate({ target: discordSignups.discordId, set: values });
    return token;
  },

  async fromRequest(req: FastifyRequest) {
    const token = req.cookies?.[PENDING_COOKIE];
    if (!token || token.length > 200) return null;
    const [row] = await db.select().from(discordSignups).where(eq(discordSignups.tokenHash, sha256(token))).limit(1);
    if (!row || row.expiresAt < new Date()) return null;
    return row;
  },

  async remove(id: string) {
    await db.delete(discordSignups).where(eq(discordSignups.id, id));
  },

  async removeForDiscord(discordId: string) {
    await db.delete(discordSignups).where(eq(discordSignups.discordId, discordId));
  },

  async removeExpired() {
    const rows = await db.delete(discordSignups).where(lt(discordSignups.expiresAt, new Date())).returning({ id: discordSignups.id });
    return rows.length;
  },

  setCookie(reply: FastifyReply, token: string) {
    reply.setCookie(PENDING_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: cookieSecure, path: '/', maxAge: DAYS * 86_400 });
  },
  clearCookie(reply: FastifyReply) {
    reply.clearCookie(PENDING_COOKIE, { path: '/' });
  },
};
