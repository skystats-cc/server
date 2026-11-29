import type { FastifyReply, FastifyRequest } from 'fastify';
import { config, devLoginEnabled } from '../../lib/config.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { accountsRepo } from '../accounts/accounts.repo.js';
import { discordRepo } from '../discord/discord.repo.js';
import { DEV_UUID } from '../dev/dev.js';

/**
 * Staff = the account's linked Discord user has STAFF_ROLE_ID in STAFF_GUILD_ID right now.
 * Checked with Discord (bot token) and cached for 60 s, so taking the role away removes access
 * within a minute. Nothing is configured → nobody is staff.
 */
const TTL_MS = 60_000;
const cache = new Map<string, { staff: boolean; until: number }>();

export const staffConfigured = () => Boolean(config.DISCORD_BOT_TOKEN && config.STAFF_GUILD_ID && config.STAFF_ROLE_ID);

export async function hasStaffRole(discordId: string): Promise<boolean> {
  const hit = cache.get(discordId);
  if (hit && hit.until > Date.now()) return hit.staff;
  let staff = false;
  try {
    const res = await fetch(`${config.DISCORD_API_BASE_URL.replace(/\/$/, '')}/guilds/${config.STAFF_GUILD_ID}/members/${discordId}`, {
      headers: { Authorization: `Bot ${config.DISCORD_BOT_TOKEN}` },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const m = (await res.json()) as { roles?: unknown };
      staff = Array.isArray(m.roles) && m.roles.includes(config.STAFF_ROLE_ID);
    } else if (res.status !== 404) {
      // Discord trouble: deny, and don't cache for long
      logger.warn({ status: res.status }, 'staff role check failed');
      cache.set(discordId, { staff: false, until: Date.now() + 10_000 });
      return false;
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'staff role check failed');
    return false;
  }
  cache.set(discordId, { staff, until: Date.now() + TTL_MS });
  return staff;
}

export async function isStaff(accountId: string): Promise<boolean> {
  if (devLoginEnabled() && (await accountsRepo.getAccount(accountId))?.uuid === DEV_UUID) return true;
  if (!staffConfigured()) return false;
  const d = await discordRepo.forAccount(accountId);
  return d ? hasStaffRole(d.discordId) : false;
}

/** Web sessions only (never API keys, the bot or the mod), and the role is re-checked every time */
export async function requireStaff(req: FastifyRequest, _reply: FastifyReply) {
  if (!req.auth || req.auth.kind !== 'web') throw new AppError(401, 'unauthorized', 'Sign in required');
  if (!(await isStaff(req.auth.accountId))) throw new AppError(403, 'not_staff', 'Staff only');
}
