/** Discord CDN avatar for a user, or the default avatar Discord shows when they haven't set one */
export function discordAvatarUrl(discordId: string, hash: string | null | undefined, size = 128): string {
  if (hash && /^(a_)?[0-9a-f]{20,40}$/i.test(hash)) {
    return `https://cdn.discordapp.com/avatars/${discordId}/${hash}.${hash.startsWith('a_') ? 'gif' : 'png'}?size=${size}`;
  }
  const index = Number((BigInt(discordId) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}
