import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { accounts, guildUnlocks, hypixelGuilds, players } from '../../db/schema.js';

export const guildRepo = {
  /** A cached guild that lists this player, if fetched since `since` */
  async cachedFor(uuid: string, since: Date) {
    const [g] = await db
      .select()
      .from(hypixelGuilds)
      .where(sql`${hypixelGuilds.members} @> ${JSON.stringify([{ uuid }])}::jsonb and ${hypixelGuilds.fetchedAt} > ${since.toISOString()}::timestamptz`)
      .limit(1);
    return g ?? null;
  },
  async save(g: typeof hypixelGuilds.$inferInsert) {
    await db.insert(hypixelGuilds).values(g).onConflictDoUpdate({ target: hypixelGuilds.id, set: { name: g.name, tag: g.tag, members: g.members, fetchedAt: g.fetchedAt } });
  },
  async get(id: string) {
    const [g] = await db.select().from(hypixelGuilds).where(eq(hypixelGuilds.id, id)).limit(1);
    return g ?? null;
  },
  async unlock(guildId: string) {
    const [u] = await db.select().from(guildUnlocks).where(eq(guildUnlocks.guildId, guildId)).limit(1);
    return u ?? null;
  },
  /** Idempotent per checkout session and per guild. True when this call unlocked it. */
  async addUnlock(row: typeof guildUnlocks.$inferInsert) {
    const rows = await db.insert(guildUnlocks).values(row).onConflictDoNothing().returning({ id: guildUnlocks.guildId });
    return rows.length > 0;
  },
  async accountsFor(uuids: string[]) {
    if (uuids.length === 0) return [];
    return db.select({ id: accounts.id, uuid: accounts.playerUuid }).from(accounts).where(inArray(accounts.playerUuid, uuids));
  },
  async username(uuid: string) {
    const [p] = await db.select({ username: players.username }).from(players).where(eq(players.uuid, uuid)).limit(1);
    return p?.username ?? null;
  },
};
