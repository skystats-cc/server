/**
 * Local development only: DEV_LOGIN=true signs the browser in as a fixed dev account with Max and
 * staff access. Refused at startup when NODE_ENV=production (see devLoginEnabled in lib/config.ts).
 */
export const DEV_UUID = '00000000000040008000000000000def';
export const DEV_USERNAME = 'DevPlayer';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/** The raw socket address, not req.ip, so a forwarded-for header can't fake it */
export const isLoopback = (remoteAddress: string | undefined) => remoteAddress !== undefined && LOOPBACK.has(remoteAddress);
