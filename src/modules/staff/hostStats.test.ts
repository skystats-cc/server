import { describe, expect, it } from 'vitest';
import { cpuPercent, parseMeminfo } from './hostStats.js';

describe('host stats', () => {
  it('reads /proc/meminfo', () => {
    const m = parseMeminfo('MemTotal:       16000000 kB\nMemFree:         1000000 kB\nMemAvailable:    6000000 kB\nSwapTotal:       2000000 kB\nSwapFree:        1500000 kB\n');
    expect(m.total).toBe(16000000 * 1024);
    expect(m.used).toBe(10000000 * 1024);
    expect(m.swapUsed).toBe(500000 * 1024);
  });
  it('turns /proc/stat deltas into CPU %', () => {
    // user nice system idle iowait irq softirq steal
    expect(cpuPercent([100, 0, 100, 800, 0, 0, 0, 0], [150, 0, 150, 900, 0, 0, 0, 0])).toBeCloseTo(50);
    expect(cpuPercent([1, 1, 1, 1, 0, 0, 0, 0], [1, 1, 1, 1, 0, 0, 0, 0])).toBe(0);
  });
});
