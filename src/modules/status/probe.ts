import { lt, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { apiProbes } from '../../db/schema.js';
import { config } from '../../lib/config.js';

export const RANGES = ['1h', '24h', '7d'] as const;
export type Range = (typeof RANGES)[number];
const KEEP_DAYS = 7;

/** How far back each view looks, and how wide each point is */
export const rangeSpec = (r: Range) => ({ '1h': { hours: 1, bucket: '1 minute', seconds: 60 }, '24h': { hours: 24, bucket: '15 minutes', seconds: 900 }, '7d': { hours: 168, bucket: '1 hour', seconds: 3600 } })[r];

const probeUrl = () => config.API_PROBE_URL || `${config.PUBLIC_WEB_URL.replace(/\/$/, '')}/v1/api/status`;

export const probeService = {
  /** One timed request to the public API (through Cloudflare, like a visitor), stored for the status page */
  async run() {
    const start = performance.now();
    let status: number | null = null;
    let ms: number | null = null;
    let ok = false;
    try {
      const res = await fetch(probeUrl(), { signal: AbortSignal.timeout(10_000), redirect: 'manual', headers: { 'user-agent': 'skystats-status-probe', 'cache-control': 'no-cache' } });
      await res.arrayBuffer();
      status = res.status;
      ms = Math.round(performance.now() - start);
      ok = res.ok;
    } catch {
      /* no answer: stored as a failed check */
    }
    await db.insert(apiProbes).values({ ms, ok, status });
    await db.delete(apiProbes).where(lt(apiProbes.at, new Date(Date.now() - KEEP_DAYS * 86_400_000)));
  },

  async series(range: Range) {
    const spec = rangeSpec(range);
    const since = new Date(Date.now() - spec.hours * 3_600_000).toISOString();
    const buckets = (await db.execute(sql`
      select date_bin(${spec.bucket}::interval, at, '2000-01-01'::timestamptz) as t,
             round(avg(ms) filter (where ok))::int as "avgMs",
             max(ms) filter (where ok)::int as "maxMs",
             count(*)::int as samples,
             count(*) filter (where not ok)::int as failed
      from api_probes where at >= ${since}::timestamptz
      group by 1 order by 1`)) as unknown as { t: Date | string; avgMs: number | null; maxMs: number | null; samples: number; failed: number }[];
    const [s] = (await db.execute(sql`
      select count(*)::int as samples,
             count(*) filter (where not ok)::int as failed,
             round(avg(ms) filter (where ok))::int as "avgMs",
             round(percentile_cont(0.95) within group (order by ms) filter (where ok))::int as "p95Ms",
             min(ms) filter (where ok)::int as "minMs"
      from api_probes where at >= ${since}::timestamptz`)) as unknown as { samples: number; failed: number; avgMs: number | null; p95Ms: number | null; minMs: number | null }[];
    const samples = s?.samples ?? 0;
    return {
      range,
      bucketSeconds: spec.seconds,
      buckets: buckets.map((b) => ({ ...b, t: new Date(b.t).toISOString() })),
      summary: {
        samples,
        avgMs: s?.avgMs ?? null,
        p95Ms: s?.p95Ms ?? null,
        minMs: s?.minMs ?? null,
        uptimePercent: samples ? Math.round((1000 * (samples - (s?.failed ?? 0))) / samples) / 10 : null,
      },
    };
  },
};
