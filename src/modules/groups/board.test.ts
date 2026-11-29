import { describe, expect, it } from 'vitest';
import { boardFromDay, boardRows, isGuildMaster } from './board.js';
import type { MemberStat } from './groups.repo.js';

const m = (id: string, o: Partial<MemberStat> = {}): MemberStat => ({
  accountId: id, uuid: id.padEnd(32, '0'), username: id, showOnLeaderboards: true, trackingEnabled: true, hideBank: true,
  activityInsights: false, modLastSeenAt: null, gain: 0, networth: 0, topMethod: null, ...o,
});

describe('boardRows', () => {
  it('hides gains of players who did not opt in, but always shows you', () => {
    const rows = boardRows([m('a', { gain: 5 }), m('b', { gain: 9, showOnLeaderboards: false }), m('me', { gain: 1, showOnLeaderboards: false })], 'me', 'today');
    expect(rows.map((r) => [r.username, r.value])).toEqual([['a', 5], ['me', 1], ['b', null]]);
    expect(rows.find((r) => r.username === 'b')!.tracked).toBe(false);
  });
  it('needs hide bank off for net worth', () => {
    const rows = boardRows([m('a', { networth: 5, hideBank: true }), m('c', { networth: 3, hideBank: false })], 'x', 'networth');
    expect(rows.map((r) => r.value)).toEqual([3, null]);
  });
  it('shows methods only with activity insights on', () => {
    const rows = boardRows([m('a', { topMethod: 'Kuudra' }), m('c', { topMethod: 'Farming', activityInsights: true })], 'x', 'week');
    expect(rows.map((r) => r.method)).toEqual([null, 'Farming']);
  });
  it('hides players who stopped tracking', () => {
    expect(boardRows([m('a', { gain: 4, trackingEnabled: false })], 'x', 'week')[0]!.value).toBeNull();
  });
});

describe('boardFromDay', () => {
  const now = new Date('2026-11-29T12:00:00Z');
  it('covers today, the last 7 days, or N days', () => {
    expect(boardFromDay('today', now)).toBe('2026-11-29');
    expect(boardFromDay('week', now)).toBe('2026-11-23');
    expect(boardFromDay(30, now)).toBe('2026-10-31');
  });
});

describe('isGuildMaster', () => {
  it('matches both Hypixel spellings', () => {
    expect(isGuildMaster('Guild Master')).toBe(true);
    expect(isGuildMaster('GUILDMASTER')).toBe(true);
    expect(isGuildMaster('Officer')).toBe(false);
  });
});
