import { readdirSync, readFileSync, statfsSync } from 'node:fs';
import os from 'node:os';

/**
 * Laptop health for the staff "Server" tab. Inside a Docker container on Linux, /proc/loadavg,
 * /proc/meminfo, /proc/stat, /proc/uptime and /sys (battery, temperatures) describe the host,
 * and statfs('/') is the disk Docker stores everything on. No Docker socket is needed.
 */
const read = (p: string) => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return null;
  }
};

export function parseMeminfo(text: string) {
  const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0) * 1024;
  const total = kb('MemTotal');
  const available = kb('MemAvailable');
  return { total, available, used: total - available, swapTotal: kb('SwapTotal'), swapUsed: kb('SwapTotal') - kb('SwapFree') };
}

/** Busy share of CPU time between two /proc/stat "cpu" lines (0-100) */
export function cpuPercent(prev: number[], next: number[]) {
  const idle = (v: number[]) => (v[3] ?? 0) + (v[4] ?? 0); // idle + iowait
  const total = (v: number[]) => v.slice(0, 8).reduce((a, b) => a + b, 0);
  const dt = total(next) - total(prev);
  if (dt <= 0) return 0;
  return Math.max(0, Math.min(100, (100 * (dt - (idle(next) - idle(prev)))) / dt));
}
const cpuTimes = () => (read('/proc/stat')?.split('\n')[0] ?? '').trim().split(/\s+/).slice(1).map(Number);

function battery() {
  try {
    const bat = readdirSync('/sys/class/power_supply').find((n) => n.startsWith('BAT'));
    if (!bat) return null;
    const base = `/sys/class/power_supply/${bat}`;
    const full = Number(read(`${base}/energy_full`) ?? read(`${base}/charge_full`) ?? 0);
    const design = Number(read(`${base}/energy_full_design`) ?? read(`${base}/charge_full_design`) ?? 0);
    return {
      percent: Number(read(`${base}/capacity`) ?? 0),
      status: (read(`${base}/status`) ?? 'Unknown').trim(), // Charging | Discharging | Full | Not charging
      health: full && design ? Math.round((100 * full) / design) : null,
    };
  } catch {
    return null;
  }
}

function temperature() {
  try {
    const temps = readdirSync('/sys/class/thermal')
      .filter((n) => n.startsWith('thermal_zone'))
      .map((n) => Number(read(`/sys/class/thermal/${n}/temp`) ?? 0) / 1000)
      .filter((t) => t > 0 && t < 150);
    return temps.length ? Math.max(...temps) : null;
  } catch {
    return null;
  }
}

function disk() {
  try {
    const s = statfsSync('/');
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    return { total, used: total - free, free };
  } catch {
    return null;
  }
}

export interface Sample {
  t: number;
  cpu: number;
  memUsed: number;
  load1: number;
}

// ---- sampler: one reading every 15 s, last hour kept in memory (cheap; resets on restart)
const EVERY_MS = 15_000;
const KEEP = 240;
const history: Sample[] = [];
let last = cpuTimes();
let lastCpu = 0;
let timer: NodeJS.Timeout | null = null;

function sample() {
  const now = cpuTimes();
  lastCpu = cpuPercent(last, now);
  last = now;
  const mem = parseMeminfo(read('/proc/meminfo') ?? '');
  history.push({ t: Date.now(), cpu: Math.round(lastCpu * 10) / 10, memUsed: mem.used, load1: os.loadavg()[0] ?? 0 });
  if (history.length > KEEP) history.shift();
}

export function startHostSampler() {
  if (timer) return;
  sample();
  timer = setInterval(sample, EVERY_MS);
  timer.unref();
}

export function hostSnapshot() {
  const [l1, l5, l15] = os.loadavg();
  return {
    hostname: os.hostname(),
    cores: os.cpus().length,
    cpuPercent: Math.round(lastCpu * 10) / 10,
    load: { one: l1, five: l5, fifteen: l15 },
    memory: parseMeminfo(read('/proc/meminfo') ?? ''),
    disk: disk(),
    uptimeSeconds: Math.round(Number((read('/proc/uptime') ?? '0').split(' ')[0])),
    battery: battery(),
    temperatureC: temperature(),
    api: { rss: process.memoryUsage().rss, heapUsed: process.memoryUsage().heapUsed, uptimeSeconds: Math.round(process.uptime()), node: process.version },
    history: [...history],
    sampleEverySeconds: EVERY_MS / 1000,
  };
}
