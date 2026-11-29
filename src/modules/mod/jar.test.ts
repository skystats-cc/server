import { describe, expect, it } from 'vitest';
import { looksLikeJar } from './jar.js';

describe('looksLikeJar', () => {
  it('accepts a zip header', () => expect(looksLikeJar(Buffer.from([0x50, 0x4b, 3, 4, 0, 0]))).toBe(true));
  it('rejects other files', () => {
    expect(looksLikeJar(Buffer.from('MZ\x90\x00\x03'))).toBe(false);
    expect(looksLikeJar(Buffer.alloc(0))).toBe(false);
  });
});
