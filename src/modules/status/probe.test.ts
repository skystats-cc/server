import { describe, expect, it } from 'vitest';
import { rangeSpec } from './ranges.js';

describe('API latency views', () => {
  it('keeps each view to a sensible number of points', () => {
    for (const r of ['1h', '24h', '7d'] as const) {
      const s = rangeSpec(r);
      const points = (s.hours * 3600) / s.seconds;
      expect(points).toBeGreaterThanOrEqual(60);
      expect(points).toBeLessThanOrEqual(168);
    }
  });
  it('never looks back further than the 7 days that are kept', () => {
    expect(rangeSpec('7d').hours).toBeLessThanOrEqual(7 * 24);
  });
});
