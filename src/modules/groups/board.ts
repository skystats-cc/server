// Pure rules for group and guild boards: who shows, what is revealed. No DB, easy to test.
import type { MemberStat } from './groups.repo.js';

export type Board = 'today' | 'week' | 'networth';

export interface BoardRow {
  uuid: string;
  username: string;
  value: number | null;
  method: string | null;
  isYou: boolean;
  tracked: boolean;
  role?: string;
}

/** Gains show for players who turned leaderboards on and still track. You always see yourself. */
export const showsGain = (m: MemberStat, isYou: boolean) => isYou || (m.showOnLeaderboards && m.trackingEnabled);
/** Net worth also needs the player to have their coins visible (hide bank off). */
export const showsNetworth = (m: MemberStat, isYou: boolean) => showsGain(m, isYou) && (isYou || !m.hideBank);

export function boardRows(stats: MemberStat[], youAccountId: string, board: Board, roles?: Map<string, string>): BoardRow[] {
  const rows = stats.map((m) => {
    const isYou = m.accountId === youAccountId;
    const tracked = board === 'networth' ? showsNetworth(m, isYou) : showsGain(m, isYou);
    const raw = board === 'networth' ? m.networth : m.gain;
    return {
      uuid: m.uuid,
      username: m.username ?? m.uuid.slice(0, 8),
      value: tracked ? (raw ?? 0) : null,
      method: tracked && (isYou || m.activityInsights) ? m.topMethod : null,
      isYou,
      tracked,
      ...(roles?.get(m.uuid) ? { role: roles.get(m.uuid) } : {}),
    };
  });
  return rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.username.localeCompare(b.username));
}

/** First UTC day a board covers */
export function boardFromDay(board: Board | number, now = new Date()) {
  const days = board === 'today' ? 0 : board === 'week' ? 6 : board === 'networth' ? 0 : Math.max(0, board - 1);
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** Hypixel writes the top rank as "Guild Master" (older guilds: "GUILDMASTER") */
export const isGuildMaster = (rank: string) => /^guild ?master$/i.test(rank.trim());
