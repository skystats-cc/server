export const RANGES = ['1h', '24h', '7d'] as const;
export type Range = (typeof RANGES)[number];
/** How far back each view looks, and how wide each point is */
export const rangeSpec = (r: Range) => ({ '1h': { hours: 1, bucket: '1 minute', seconds: 60 }, '24h': { hours: 24, bucket: '15 minutes', seconds: 900 }, '7d': { hours: 168, bucket: '1 hour', seconds: 3600 } })[r];
