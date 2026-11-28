import { describe, expect, it } from 'vitest';
import { isMaskedColumn } from './mask.js';

describe('staff database browser', () => {
  it('never shows secrets', () => {
    for (const c of ['token_hash', 'secret_hash', 'key_hash', 'code_hash', 'secret', 'code', 'password']) expect(isMaskedColumn(c)).toBe(true);
    for (const c of ['key', 'username', 'player_uuid', 'discord_id', 'prefix', 'created_at', 'hashtag']) expect(isMaskedColumn(c)).toBe(false);
  });
});
