import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { groupMembers, groups } from '../../db/schema.js';

export interface MemberStat {
  accountId: string;
  uuid: string;
  username: string | null;
  showOnLeaderboards: boolean;
  trackingEnabled: boolean;
  hideBank: boolean;
  activityInsights: boolean;
  modLastSeenAt: Date | null;
  gain: number | null;
  networth: number | null;
  topMethod: string | null;
}

export const groupsRepo = {
  async forAccount(accountId: string) {
    return (await db.execute(sql`
      select g.id, g.name, g.invite_code as "inviteCode", g.owner_account_id = ${accountId} as owner,
             (select count(*) from group_members m2 where m2.group_id = g.id)::int as members
      from groups g join group_members m on m.group_id = g.id and m.account_id = ${accountId}
      order by m.joined_at`)) as unknown as { id: string; name: string; inviteCode: string; owner: boolean; members: number }[];
  },
  countOwned: async (accountId: string) =>
    (await db.select({ n: sql<number>`count(*)::int` }).from(groups).where(eq(groups.ownerAccountId, accountId)))[0]?.n ?? 0,
  countJoined: async (accountId: string) =>
    (await db.select({ n: sql<number>`count(*)::int` }).from(groupMembers).where(eq(groupMembers.accountId, accountId)))[0]?.n ?? 0,
  countMembers: async (groupId: string) =>
    (await db.select({ n: sql<number>`count(*)::int` }).from(groupMembers).where(eq(groupMembers.groupId, groupId)))[0]?.n ?? 0,

  async create(ownerAccountId: string, name: string, inviteCode: string) {
    return db.transaction(async (tx) => {
      const [g] = await tx.insert(groups).values({ name, ownerAccountId, inviteCode }).onConflictDoNothing().returning();
      if (!g) return null;
      await tx.insert(groupMembers).values({ groupId: g.id, accountId: ownerAccountId });
      return g;
    });
  },
  async get(id: string) {
    const [g] = await db.select().from(groups).where(eq(groups.id, id)).limit(1);
    return g ?? null;
  },
  async byInvite(code: string) {
    const [g] = await db.select().from(groups).where(eq(groups.inviteCode, code)).limit(1);
    return g ?? null;
  },
  async isMember(groupId: string, accountId: string) {
    const [r] = await db.select({ a: groupMembers.accountId }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.accountId, accountId))).limit(1);
    return Boolean(r);
  },
  async join(groupId: string, accountId: string) {
    await db.insert(groupMembers).values({ groupId, accountId }).onConflictDoNothing();
  },
  async leave(groupId: string, accountId: string) {
    const rows = await db.delete(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.accountId, accountId))).returning();
    return rows.length > 0;
  },
  /** Oldest remaining member, to hand a group on when its owner leaves */
  async oldestMember(groupId: string) {
    const [r] = await db.select({ accountId: groupMembers.accountId }).from(groupMembers).where(eq(groupMembers.groupId, groupId)).orderBy(asc(groupMembers.joinedAt)).limit(1);
    return r?.accountId ?? null;
  },
  async setOwner(groupId: string, accountId: string) {
    await db.update(groups).set({ ownerAccountId: accountId }).where(eq(groups.id, groupId));
  },
  async remove(groupId: string) {
    await db.delete(groups).where(eq(groups.id, groupId));
  },
  async rename(groupId: string, name: string) {
    await db.update(groups).set({ name }).where(eq(groups.id, groupId));
  },
  async newInvite(groupId: string, code: string) {
    await db.update(groups).set({ inviteCode: code }).where(eq(groups.id, groupId));
  },
  async memberAccountIds(groupId: string) {
    return (await db.select({ accountId: groupMembers.accountId }).from(groupMembers).where(eq(groupMembers.groupId, groupId))).map((r) => r.accountId);
  },

  /**
   * Gains since `fromDay` (all of a player's profiles, from the daily rollup), latest total, and
   * their most-played activity. Shared by group and guild boards; callers decide what to reveal.
   */
  async stats(accountIds: string[], fromDay: string): Promise<MemberStat[]> {
    if (accountIds.length === 0) return [];
    const ids = sql.join(accountIds.map((id) => sql`${id}::uuid`), sql`, `);
    return (await db.execute(sql`
      select a.id as "accountId", a.player_uuid as uuid, p.username,
             a.show_on_leaderboards as "showOnLeaderboards", a.tracking_enabled as "trackingEnabled",
             a.hide_bank as "hideBank", a.activity_insights as "activityInsights", a.mod_last_seen_at as "modLastSeenAt",
             (select sum(coalesce(d.close_total,0) - coalesce(d.open_total,0))::float from member_daily d
                where d.player_uuid = a.player_uuid and d.day >= ${fromDay}) as gain,
             (select sum(x.close_total)::float from (
                select distinct on (d.profile_id) d.close_total from member_daily d
                where d.player_uuid = a.player_uuid order by d.profile_id, d.day desc) x) as networth,
             (select s.activity from play_sessions s where s.account_id = a.id and s.activity is not null and s.started_at >= ${fromDay}::date
                group by s.activity order by count(*) desc limit 1) as "topMethod"
      from accounts a join players p on p.uuid = a.player_uuid
      where a.id in (${ids})`)) as unknown as MemberStat[];
  },

  /** Daily gain series for one player since `fromDay` (all profiles summed) */
  async dailyGains(uuid: string, fromDay: string) {
    return (await db.execute(sql`
      select d.day, sum(coalesce(d.close_total,0) - coalesce(d.open_total,0))::float as gain
      from member_daily d where d.player_uuid = ${uuid} and d.day >= ${fromDay}
      group by d.day order by d.day`)) as unknown as { day: string; gain: number }[];
  },
};
