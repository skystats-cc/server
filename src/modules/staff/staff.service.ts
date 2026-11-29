import { and, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { announcements, auditLog } from '../../db/schema.js';
import { AppError, ConflictError, NotFoundError } from '../../lib/errors.js';
import { audit } from '../audit/audit.repo.js';
import { entitlementsRepo } from '../entitlements/entitlements.repo.js';
import { entitlementsService } from '../entitlements/entitlements.service.js';
import type { Tier } from '../entitlements/tiers.js';
import { platformRepo } from '../platform/platform.repo.js';
import { platformService } from '../platform/platform.service.js';
import { isMaskedColumn } from './mask.js';
import { hostSnapshot } from './hostStats.js';

type Row = Record<string, unknown>;

// ---------------------------------------------------------------- database browser (read-only)
// Every table in the public schema except these, which only hold login secrets
const HIDDEN_TABLES = new Set(['sessions', 'oauth_states']);

async function tableColumns() {
  const rows = (await db.execute(sql`
    select c.table_name as "table", c.column_name as "column", c.data_type as "type"
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
    order by c.table_name, c.ordinal_position`)) as unknown as { table: string; column: string; type: string }[];
  const map = new Map<string, { name: string; type: string; masked: boolean }[]>();
  for (const r of rows) {
    if (HIDDEN_TABLES.has(r.table)) continue;
    if (!map.has(r.table)) map.set(r.table, []);
    map.get(r.table)!.push({ name: r.column, type: r.type, masked: isMaskedColumn(r.column) });
  }
  return map;
}

export const staffService = {
  // ---- overview
  async overview() {
    const [c] = (await db.execute(sql`
      select
        (select count(*) from accounts)::int as accounts,
        (select count(*) from accounts where created_at > now() - interval '7 days')::int as "newThisWeek",
        (select count(*) from accounts where mod_last_seen_at > now() - interval '7 days')::int as "modActiveWeek",
        (select count(*) from discord_identities)::int as "discordLinked",
        (select count(*) from discord_signups)::int as "pendingSignups",
        (select count(*) from accounts where banned_at is not null)::int as banned`)) as unknown as Row[];
    const tiers = (await db.execute(sql`
      select tier, status, count(*)::int as n from entitlements where status <> 'none' group by 1, 2 order by 1, 2`)) as unknown as Row[];
    const jobs = await platformService.jobHealth();
    return { counts: c ?? {}, plans: tiers, lateJobs: jobs.filter((j) => j.late).map((j) => j.name), dataQuality: await platformRepo.dataQuality() };
  },

  // ---- trends for the admin graphs: one row per day (zeros filled in), 7, 30 or 90 days
  async trends(range: number = 30) {
    const span = [7, 30, 90].includes(range) ? range : 30;
    const days = (await db.execute(sql`
      with d as (select generate_series(current_date - (${span}::int - 1), current_date, interval '1 day')::date as day)
      select to_char(d.day, 'YYYY-MM-DD') as day,
             (select count(*) from accounts a where a.created_at::date = d.day)::int as signups,
             (select count(distinct s.account_id) from play_sessions s where s.started_at::date = d.day)::int as "activePlayers",
             (select count(*) from play_sessions s where s.started_at::date = d.day)::int as sessions,
             (select count(*) from audit_log l where l.actor = 'staff' and l.at::date = d.day)::int as "staffActions",
             (select count(*) from pairings p where p.created_at::date = d.day)::int as "pairingsStarted",
             (select count(*) from pairings p where p.created_at::date = d.day and p.status <> 'pending')::int as "pairingsClaimed",
             (select count(*) from discord_identities i where i.linked_at::date = d.day)::int as "discordLinks"
      from d order by d.day`)) as unknown as Row[];
    const modVersions = (await db.execute(sql`
      select coalesce(mod_version, 'none yet') as version, count(*)::int as players
      from accounts group by 1 order by 2 desc, 1 limit 8`)) as unknown as Row[];
    const [feat] = (await db.execute(sql`
      select (select count(*) from accounts where tracking_enabled)::int as "trackingOn",
             (select count(*) from accounts)::int as total,
             (select count(*) from discord_identities)::int as "discordLinked",
             (select count(*) from accounts where mod_last_seen_at is not null)::int as "everUsedMod"`)) as unknown as Row[];

    // Where people give up: each step counts people who got that far in the window
    const [f] = (await db.execute(sql`
      with w as (select now() - (${span}::int * interval '1 day') as since)
      select
        (select count(*) from pairings, w where created_at >= w.since)::int as "codesShown",
        (select count(*) from pairings, w where created_at >= w.since and status <> 'pending')::int as "codesClaimed",
        (select count(*) from pairings, w where created_at >= w.since and status = 'pending' and expires_at < now())::int as "codesExpired",
        (select count(*) from discord_signups)::int as "discordWaiting",
        (select count(*) from accounts, w where created_at >= w.since)::int as "accountsCreated",
        (select count(*) from accounts, w where created_at >= w.since and mod_last_seen_at is not null)::int as "usedMod",
        (select count(*) from accounts, w where created_at >= w.since and exists (select 1 from play_sessions s where s.account_id = accounts.id))::int as "played",
        (select count(*) from accounts, w where created_at >= w.since and exists (select 1 from discord_identities i where i.account_id = accounts.id))::int as "linkedDiscord",
        (select count(*) from accounts, w where created_at >= w.since and mod_last_seen_at > now() - interval '7 days')::int as "activeNow",
        (select count(*) from accounts a, w where a.created_at >= w.since and exists (select 1 from entitlements e where e.account_id = a.id and e.status in ('active', 'trialing') and e.tier <> 'free'))::int as paying`)) as unknown as Row[];
    const n = (k: string) => Number(f?.[k] ?? 0);
    const steps = [
      { key: 'codes', label: 'Opened the link page', count: n('codesShown'), note: 'a pairing code was shown' },
      { key: 'claimed', label: 'Entered the code in the mod', count: n('codesClaimed'), note: `${n('codesExpired')} codes expired unused` },
      { key: 'accounts', label: 'Account created', count: n('accountsCreated'), note: 'Minecraft ownership proven' },
      { key: 'mod', label: 'Mod connected', count: n('usedMod'), note: 'the mod has phoned home' },
      { key: 'played', label: 'Played a tracked session', count: n('played'), note: 'at least one play session' },
      { key: 'active', label: 'Still active this week', count: n('activeNow'), note: 'mod seen in the last 7 days' },
      { key: 'paying', label: 'On Pro or Max', count: n('paying'), note: 'active paid plan' },
    ].map((st, i, all) => ({ ...st, ofPrevious: i === 0 || all[i - 1]!.count === 0 ? null : Math.round((st.count / all[i - 1]!.count) * 1000) / 10 }));

    const hours = (await db.execute(sql`
      select extract(hour from created_at at time zone 'UTC')::int as hour, count(*)::int as signups
      from accounts where created_at > now() - interval '30 days' group by 1 order by 1`)) as unknown as Row[];
    const [ret] = (await db.execute(sql`
      select count(*)::int as cohort,
             count(*) filter (where mod_last_seen_at > now() - interval '7 days')::int as retained
      from accounts where created_at between now() - interval '14 days' and now() - interval '7 days'`)) as unknown as Row[];
    return {
      range: span,
      days,
      modVersions,
      funnel: feat ?? {},
      steps,
      pendingDiscordSignups: n('discordWaiting'),
      signupHours: Array.from({ length: 24 }, (_, h) => ({ hour: h, signups: Number(hours.find((r) => r.hour === h)?.signups ?? 0) })),
      retention: { cohort: Number(ret?.cohort ?? 0), retained: Number(ret?.retained ?? 0) },
    };
  },

  // ---- server dashboard: laptop, API process, database and queues
  async server() {
    const [dbRow] = (await db.execute(sql`
      select pg_database_size(current_database())::bigint as "sizeBytes",
             (select count(*) from pg_stat_activity where datname = current_database())::int as connections,
             (select setting::int from pg_settings where name = 'max_connections') as "maxConnections",
             (select extract(epoch from now() - pg_postmaster_start_time()))::int as "uptimeSeconds"`)) as unknown as Row[];
    const biggest = (await db.execute(sql`
      select relname as "table", pg_total_relation_size(c.oid)::bigint as bytes
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' order by 2 desc limit 8`)) as unknown as Row[];
    let queues: Row[] = [];
    try {
      queues = (await db.execute(sql`
        select name,
               count(*) filter (where state in ('created', 'retry'))::int as waiting,
               count(*) filter (where state = 'active')::int as active,
               count(*) filter (where state = 'failed' and completed_on > now() - interval '1 hour')::int as "failedLastHour"
        from pgboss.job group by name order by waiting desc, name limit 30`)) as unknown as Row[];
    } catch {
      /* queue tables not created yet */
    }
    return { host: hostSnapshot(), database: { ...(dbRow ?? {}), biggest }, queues };
  },

  // ---- users
  async searchUsers(q: string) {
    const like = `${q.replace(/[%_\\]/g, '\\$&')}%`;
    const uuid = q.toLowerCase().replace(/-/g, '');
    return (await db.execute(sql`
      select a.id as "accountId", a.player_uuid as uuid, p.username, a.created_at as "createdAt", a.banned_at as "bannedAt",
             a.mod_last_seen_at as "modLastSeenAt", coalesce(e.tier, 'free') as tier, coalesce(e.status, 'none') as status,
             d.discord_username as "discordUsername"
      from accounts a
      join players p on p.uuid = a.player_uuid
      left join entitlements e on e.account_id = a.id
      left join discord_identities d on d.account_id = a.id
      where p.username ilike ${like} or a.player_uuid like ${`${uuid}%`} or d.discord_username ilike ${like} or d.discord_id = ${q}
      order by p.username limit 25`)) as unknown as Row[];
  },

  async user(viewerId: string, accountId: string) {
    const [a] = (await db.execute(sql`
      select a.id as "accountId", a.player_uuid as uuid, p.username, a.created_at as "createdAt", a.last_login_at as "lastLoginAt",
             a.banned_at as "bannedAt", a.mod_version as "modVersion", a.mod_last_seen_at as "modLastSeenAt", a.tracking_enabled as "trackingEnabled",
             a.profile_public as "profilePublic", a.show_on_leaderboards as "showOnLeaderboards", a.discord_public as "discordPublic",
             d.discord_id as "discordId", d.discord_username as "discordUsername",
             (select count(*) from member_snapshots s where s.player_uuid = a.player_uuid)::int as snapshots,
             (select count(*) from play_sessions s where s.account_id = a.id)::int as sessions
      from accounts a join players p on p.uuid = a.player_uuid
      left join discord_identities d on d.account_id = a.id
      where a.id = ${accountId}`)) as unknown as Row[];
    if (!a) throw new NotFoundError('user');
    await audit.log('staff', 'staff.user_viewed', accountId, { by: viewerId });
    const e = await entitlementsRepo.get(accountId);
    const history = await db
      .select({ at: auditLog.at, actor: auditLog.actor, action: auditLog.action, details: auditLog.details })
      .from(auditLog)
      .where(eq(auditLog.accountId, accountId))
      .orderBy(desc(auditLog.at))
      .limit(30);
    return {
      ...a,
      plan: { ...(await entitlementsService.describe(accountId)), viaStripe: Boolean(e?.stripeSubscriptionId), features: undefined },
      history,
    };
  },

  /** Give or take a plan. Paid Stripe subscriptions are changed in Stripe, never here. */
  async setMembership(staffId: string, accountId: string, tier: Tier, days: number) {
    const e = await entitlementsRepo.get(accountId);
    if (e?.stripeSubscriptionId && ['active', 'trialing', 'past_due'].includes(e.status)) {
      throw new ConflictError('stripe_subscription', 'This player pays through Stripe. Change or refund it in the Stripe dashboard instead.');
    }
    const plan = await platformService.adminOverride(accountId, tier, days);
    await audit.log('staff', tier === 'free' ? 'staff.membership_removed' : 'staff.membership_given', accountId, { by: staffId, tier, days });
    return plan;
  },

  async setBan(staffId: string, accountId: string, banned: boolean, reason: string) {
    if (staffId === accountId) throw new AppError(400, 'bad_request', "You can't suspend yourself");
    await platformRepo.ban(accountId, banned);
    await audit.log('staff', banned ? 'staff.banned' : 'staff.unbanned', accountId, { by: staffId, reason });
  },

  // ---- announcements
  active: () =>
    db
      .select({ id: announcements.id, message: announcements.message, level: announcements.level, startsAt: announcements.startsAt, endsAt: announcements.endsAt })
      .from(announcements)
      .where(and(lte(announcements.startsAt, new Date()), or(isNull(announcements.endsAt), gt(announcements.endsAt, new Date()))))
      .orderBy(desc(announcements.startsAt))
      .limit(3),
  listAnnouncements: () => db.select().from(announcements).orderBy(desc(announcements.createdAt)).limit(50),
  async createAnnouncement(staffId: string, v: { message: string; level: string; hours: number | null }) {
    const [r] = await db
      .insert(announcements)
      .values({ message: v.message, level: v.level, endsAt: v.hours ? new Date(Date.now() + v.hours * 3_600_000) : null, createdBy: staffId })
      .returning();
    await audit.log('staff', 'staff.announcement_created', null, { by: staffId, id: r!.id, level: v.level });
    return r!;
  },
  async endAnnouncement(staffId: string, id: string) {
    const r = await db.update(announcements).set({ endsAt: new Date() }).where(eq(announcements.id, id)).returning({ id: announcements.id });
    if (r.length === 0) throw new NotFoundError('announcement');
    await audit.log('staff', 'staff.announcement_ended', null, { by: staffId, id });
  },

  // ---- database browser
  async tables() {
    const cols = await tableColumns();
    const counts = (await db.execute(sql`
      select relname as "table", greatest(reltuples, 0)::bigint as estimate
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'`)) as unknown as { table: string; estimate: string }[];
    const est = new Map(counts.map((c) => [c.table, Number(c.estimate)]));
    return [...cols.entries()].map(([name, columns]) => ({ name, rowsEstimate: est.get(name) ?? 0, columns }));
  },

  /** Read-only page of one table. Identifiers come from the catalogue, never from the request text. */
  async rows(staffId: string, table: string, o: { limit: number; offset: number; orderBy?: string; desc: boolean; column?: string; value?: string }) {
    const cols = (await tableColumns()).get(table);
    if (!cols) throw new NotFoundError('table');
    const names = cols.map((c) => c.name);
    const order = o.orderBy && names.includes(o.orderBy) ? o.orderBy : names.includes('created_at') ? 'created_at' : names[0]!;
    const filterCol = o.column && names.includes(o.column) && !isMaskedColumn(o.column) ? o.column : null;
    const where = filterCol && o.value !== undefined ? sql`where ${sql.identifier(filterCol)}::text = ${o.value}` : sql``;
    const rows = (await db.execute(sql`
      select * from ${sql.identifier(table)} ${where}
      order by ${sql.identifier(order)} ${o.desc ? sql`desc` : sql`asc`} nulls last
      limit ${o.limit} offset ${o.offset}`)) as unknown as Row[];
    await audit.log('staff', 'staff.db_viewed', null, { by: staffId, table, filter: filterCol, offset: o.offset });
    return {
      table,
      columns: cols,
      orderBy: order,
      rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, isMaskedColumn(k) && v !== null ? '•••' : v]))),
    };
  },
};

