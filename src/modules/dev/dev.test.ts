import { describe, expect, it } from 'vitest';
import { isLoopback } from './dev.js';

describe('dev login', () => {
  it('only accepts loopback socket addresses', () => {
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('192.168.1.10')).toBe(false);
    expect(isLoopback('172.18.0.5')).toBe(false);
    expect(isLoopback(undefined)).toBe(false);
  });
});
