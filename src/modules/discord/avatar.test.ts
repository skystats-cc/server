import { describe, expect, it } from 'vitest';
import { discordAvatarUrl } from './avatar.js';

describe('discordAvatarUrl', () => {
  it('uses the avatar hash when there is one, animated ones as gif', () => {
    expect(discordAvatarUrl('80351110224678912', '8342729096ea3675442027381ff50dfe')).toBe('https://cdn.discordapp.com/avatars/80351110224678912/8342729096ea3675442027381ff50dfe.png?size=128');
    expect(discordAvatarUrl('80351110224678912', 'a_8342729096ea3675442027381ff50dfe')).toContain('.gif?size=128');
  });
  it('falls back to a default avatar, and never builds a URL from a bad hash', () => {
    expect(discordAvatarUrl('80351110224678912', null)).toMatch(/embed\/avatars\/[0-5]\.png$/);
    expect(discordAvatarUrl('80351110224678912', '../../evil')).toMatch(/embed\/avatars\/[0-5]\.png$/);
  });
});
