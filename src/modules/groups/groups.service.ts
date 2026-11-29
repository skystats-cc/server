import { randomBytes } from 'node:crypto';
import { config } from '../../lib/config.js';
import { AppError, ConflictError, NotFoundError } from '../../lib/errors.js';
import { audit } from '../audit/audit.repo.js';
import { entitlementsService } from '../entitlements/entitlements.service.js';
import { visibleFrom } from '../entitlements/tiers.js';
import { boardFromDay, boardRows, showsGain, type Board } from './board.js';
import { groupsRepo } from './groups.repo.js';

export const MAX_OWNED = 10;
export const MAX_JOINED = 25;
export const MAX_MEMBERS = 50;

const newInvite = () => randomBytes(9).toString('base64url');
const inviteUrl = (code: string) => `${config.PUBLIC_WEB_URL.replace(/\/$/, '')}/groups?join=${code}`;

async function memberGroup(groupId: string, accountId: string) {
  const g = await groupsRepo.get(groupId);
  // Not a member looks the same as missing
  if (!g || !(await groupsRepo.isMember(groupId, accountId))) throw new NotFoundError('group');
  return g;
}

export const groupsService = {
  async list(accountId: string) {
    const rows = await groupsRepo.forAccount(accountId);
    return { groups: rows.map((g) => ({ id: g.id, name: g.name, members: g.members, owner: g.owner, inviteUrl: inviteUrl(g.inviteCode) })) };
  },

  async create(accountId: string, name: string) {
    if ((await groupsRepo.countOwned(accountId)) >= MAX_OWNED) throw new ConflictError('too_many_groups', `You can own up to ${MAX_OWNED} groups`);
    if ((await groupsRepo.countJoined(accountId)) >= MAX_JOINED) throw new ConflictError('too_many_groups', `You can be in up to ${MAX_JOINED} groups`);
    const g = await groupsRepo.create(accountId, name, newInvite());
    if (!g) throw new Error('could not allocate an invite code');
    await audit.log('user', 'group.created', accountId, { groupId: g.id });
    return { id: g.id, name: g.name, members: 1, owner: true, inviteUrl: inviteUrl(g.inviteCode) };
  },

  async join(accountId: string, code: string) {
    const g = await groupsRepo.byInvite(code);
    if (!g) throw new NotFoundError('invite');
    if (await groupsRepo.isMember(g.id, accountId)) return { id: g.id, name: g.name, joined: false };
    if ((await groupsRepo.countJoined(accountId)) >= MAX_JOINED) throw new ConflictError('too_many_groups', `You can be in up to ${MAX_JOINED} groups`);
    if ((await groupsRepo.countMembers(g.id)) >= MAX_MEMBERS) throw new ConflictError('group_full', `Groups hold up to ${MAX_MEMBERS} players`);
    await groupsRepo.join(g.id, accountId);
    await audit.log('user', 'group.joined', accountId, { groupId: g.id });
    return { id: g.id, name: g.name, joined: true };
  },

  /** Leave. An owner leaving hands the group to the longest-standing member; the last one out deletes it. */
  async leave(accountId: string, groupId: string) {
    const g = await memberGroup(groupId, accountId);
    await groupsRepo.leave(groupId, accountId);
    if (g.ownerAccountId === accountId) {
      const next = await groupsRepo.oldestMember(groupId);
      if (next) await groupsRepo.setOwner(groupId, next);
      else await groupsRepo.remove(groupId);
    }
    await audit.log('user', 'group.left', accountId, { groupId });
  },

  async update(accountId: string, groupId: string, set: { name?: string; resetInvite?: boolean }) {
    const g = await memberGroup(groupId, accountId);
    if (g.ownerAccountId !== accountId) throw new AppError(403, 'forbidden', 'Only the owner can change the group');
    if (set.name) await groupsRepo.rename(groupId, set.name);
    if (set.resetInvite) await groupsRepo.newInvite(groupId, newInvite());
    return (await this.list(accountId)).groups.find((x) => x.id === groupId)!;
  },

  async remove(accountId: string, groupId: string) {
    const g = await memberGroup(groupId, accountId);
    if (g.ownerAccountId !== accountId) throw new AppError(403, 'forbidden', 'Only the owner can delete the group');
    await groupsRepo.remove(groupId);
    await audit.log('user', 'group.deleted', accountId, { groupId });
  },

  async leaderboard(accountId: string, groupId: string, board: Board) {
    await memberGroup(groupId, accountId);
    const stats = await groupsRepo.stats(await groupsRepo.memberAccountIds(groupId), boardFromDay(board));
    return { board, rows: boardRows(stats, accountId, board) };
  },

  /** Max: your daily gains next to another member's (if they show on boards), within your history window */
  async compare(accountId: string, groupId: string, uuid: string, days: number) {
    const tier = await entitlementsService.require(accountId, 'groups.compare');
    await memberGroup(groupId, accountId);
    const stats = await groupsRepo.stats(await groupsRepo.memberAccountIds(groupId), boardFromDay(days));
    const me = stats.find((s) => s.accountId === accountId)!;
    const them = stats.find((s) => s.uuid === uuid);
    if (!them || !showsGain(them, them.accountId === accountId)) throw new NotFoundError('member');
    const allowed = visibleFrom(tier);
    const wanted = new Date(boardFromDay(days));
    const from = (allowed && allowed > wanted ? allowed : wanted).toISOString().slice(0, 10);
    return {
      days,
      you: { uuid: me.uuid, username: me.username, points: await groupsRepo.dailyGains(me.uuid, from) },
      them: { uuid: them.uuid, username: them.username, points: await groupsRepo.dailyGains(them.uuid, from) },
    };
  },
};
