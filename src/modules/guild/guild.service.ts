import { fetchGuildOf, hasHypixelKey } from '../../ingest/hypixel.js';
import { config } from '../../lib/config.js';
import { ConflictError, NotFoundError, UnavailableError } from '../../lib/errors.js';
import { audit } from '../audit/audit.repo.js';
import { stripeRequest } from '../billing/stripe.js';
import { entitlementsService } from '../entitlements/entitlements.service.js';
import { ONE_OFF_GBP } from '../entitlements/tiers.js';
import { boardFromDay, boardRows, isGuildMaster } from '../groups/board.js';
import { groupsRepo } from '../groups/groups.repo.js';
import { guildRepo } from './guild.repo.js';

const CACHE_MS = 60 * 60_000;
const DAY = 86_400_000;

export const guildService = {
  /** The player's Hypixel guild: from the hour-long cache, else one keyed lookup. Null when not in one. */
  async lookup(uuid: string) {
    const cached = await guildRepo.cachedFor(uuid, new Date(Date.now() - CACHE_MS));
    if (cached) return cached;
    if (!hasHypixelKey()) throw new UnavailableError('Guild lookups are not set up');
    const r = await fetchGuildOf(uuid);
    if (!r.guild) return null;
    const row = {
      id: r.guild._id,
      name: r.guild.name,
      tag: r.guild.tag ?? null,
      members: r.guild.members.map((m) => ({ uuid: m.uuid.replace(/-/g, '').toLowerCase(), rank: m.rank })),
      fetchedAt: new Date(),
    };
    await guildRepo.save(row);
    return row;
  },

  /**
   * Unlocked by a lifetime purchase, or by the Guild Master's Max while it lasts. Locked guilds show
   * their name and size only. Rows follow the same rules as group boards (opt-in leaderboards).
   */
  async mine(accountId: string, uuid: string, days: number) {
    const g = await this.lookup(uuid);
    if (!g) throw new NotFoundError('guild');
    const gm = g.members.find((m) => isGuildMaster(m.rank));
    const members = await guildRepo.accountsFor(g.members.map((m) => m.uuid));
    const gmAccount = gm ? members.find((m) => m.uuid === gm.uuid) : undefined;
    const unlock = await guildRepo.unlock(g.id);
    const gmMax = gmAccount ? (await entitlementsService.tierOf(gmAccount.id)) === 'max' : false;
    const state = unlock ? 'lifetime' : gmMax ? 'max' : 'locked';
    const gmName = gm ? ((await guildRepo.username(gm.uuid)) ?? 'the Guild Master') : 'the Guild Master';

    const stats = await groupsRepo.stats(members.map((m) => m.id), boardFromDay(days));
    const tracked = stats.filter((s) => s.trackingEnabled && s.modLastSeenAt && Date.now() - s.modLastSeenAt.getTime() < 30 * DAY).length;
    const base = {
      id: g.id,
      tag: g.tag,
      name: g.name,
      guildMaster: gmName,
      members: g.members.length,
      tracked,
      state,
      unlockedBy: state === 'max' ? gmName : null,
      youAreGuildMaster: gm?.uuid === uuid,
      inviteUrl: `${config.PUBLIC_WEB_URL.replace(/\/$/, '')}/download`,
    };
    if (state === 'locked') return { ...base, earned: null, topMethod: null, activeToday: 0, rows: [] };

    const roles = new Map(g.members.map((m) => [m.uuid, m.rank]));
    const rows = boardRows(stats, accountId, 'week', roles);
    const shown = rows.filter((r) => r.tracked);
    const methods = new Map<string, number>();
    for (const r of shown) if (r.method) methods.set(r.method, (methods.get(r.method) ?? 0) + 1);
    const today = new Date().toISOString().slice(0, 10);
    const shownIds = new Set(shown.map((r) => r.uuid));
    return {
      ...base,
      earned: shown.reduce((a, r) => a + (r.value ?? 0), 0),
      topMethod: [...methods].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      activeToday: stats.filter((s) => shownIds.has(s.uuid) && s.modLastSeenAt && s.modLastSeenAt.toISOString().slice(0, 10) === today).length,
      rows,
    };
  },

  /** Stripe Checkout for the one-off guild unlock. Any member of the guild can buy it for that guild. */
  async unlockCheckout(accountId: string, uuid: string, guildId: string) {
    const g = await this.lookup(uuid);
    if (!g || g.id !== guildId) throw new NotFoundError('guild');
    if (await guildRepo.unlock(g.id)) throw new ConflictError('already_unlocked', 'This guild is already unlocked');
    const s = await stripeRequest<{ url: string }>('POST', '/checkout/sessions', {
      mode: 'payment',
      ...(config.STRIPE_GUILD_PRICE
        ? { 'line_items[0][price]': config.STRIPE_GUILD_PRICE }
        : {
            'line_items[0][price_data][currency]': 'gbp',
            'line_items[0][price_data][unit_amount]': String(Math.round(ONE_OFF_GBP.guildLifetime * 100)),
            'line_items[0][price_data][tax_behavior]': 'inclusive',
            'line_items[0][price_data][product_data][name]': `Guild dashboard unlock: ${g.name}`,
          }),
      'line_items[0][quantity]': '1',
      client_reference_id: accountId,
      'metadata[kind]': 'guild_unlock',
      'metadata[guildId]': g.id,
      'metadata[guildName]': g.name.slice(0, 100),
      success_url: `${config.PUBLIC_WEB_URL}/guild?unlock=success`,
      cancel_url: `${config.PUBLIC_WEB_URL}/guild`,
      'consent_collection[terms_of_service]': 'required',
      'custom_text[terms_of_service_acceptance][message]':
        'One payment unlocks this guild’s dashboard for every member, for as long as the guild exists. Prices include VAT.',
      'automatic_tax[enabled]': 'true',
    });
    await audit.log('user', 'guild.unlock_checkout', accountId, { guildId: g.id });
    return { url: s.url };
  },

  /** From the Stripe webhook */
  async completeUnlock(sessionId: string, purchaserAccountId: string | null, guildId: string, guildName: string | null) {
    if (!guildId) return false;
    const added = await guildRepo.addUnlock({ guildId, guildName, purchaserAccountId, stripeSessionId: sessionId });
    if (added) await audit.log('stripe', 'guild.unlocked', purchaserAccountId, { guildId });
    return added;
  },
};
