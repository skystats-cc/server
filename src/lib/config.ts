import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().url(),
  ADMIN_API_KEY: z.string().min(16, 'ADMIN_API_KEY must be at least 16 characters'),

  // HTTP hardening
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'), // behind cloudflared / Caddy in production
  // Comma-separated browser origins allowed to call the API cross-origin, e.g. https://skystats.cc
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(120),

  HYPIXEL_API_BASE_URL: z.string().url().default('https://api.hypixel.net/v2'),
  // Only needed for keyed endpoints (player/profile data). Bazaar + status work without it.
  HYPIXEL_API_KEY: z.string().default(''),
  // Hypixel limits keys per 5-minute window; set this to your key's limit.
  HYPIXEL_RATE_LIMIT_PER_5MIN: z.coerce.number().positive().default(300),
  HYPIXEL_STATUS_URL: z.string().url().default('https://status.hypixel.net/api/v2/summary.json'),

  // Mojang session server: verifies mod logins (hasJoined) and looks up usernames
  MOJANG_SESSION_URL: z.string().url().default('https://sessionserver.mojang.com'),
  MOJANG_RATE_LIMIT_PER_MIN: z.coerce.number().positive().default(100),

  // Sessions
  SESSION_COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'), // auto = secure in production
  WEB_SESSION_DAYS: z.coerce.number().int().positive().default(30),
  MOD_SESSION_DAYS: z.coerce.number().int().positive().default(90),

  // SkyBlock profiles
  // On-demand profile lookups are cached this long. Keep it high: Hypixel forbids continuous polling.
  PROFILE_REFRESH_MIN_MINUTES: z.coerce.number().positive().default(60),
  MEMBER_SNAPSHOT_MIN_MINUTES: z.coerce.number().positive().default(5), // mod-reported money-history resolution

  // Billing (Stripe). Without STRIPE_SECRET_KEY, checkout and the portal return 503.
  STRIPE_SECRET_KEY: z.string().default(''),
  STRIPE_WEBHOOK_SECRET: z.string().default(''),
  // Comma-separated Stripe price ids per tier (monthly, yearly, ...)
  STRIPE_PRICES_PRO: z.string().default('').transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  STRIPE_PRICES_MAX: z.string().default('').transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  PUBLIC_WEB_URL: z.string().url().default('https://skystats.cc'),
  BILLING_GRACE_DAYS: z.coerce.number().int().min(0).default(7), // paid features after a failed payment
  SOFT_RETENTION_DAYS: z.coerce.number().int().min(0).default(30), // hidden-not-deleted window after downgrade

  // Discord login (OAuth2, scope "identify" only). Empty client id = Discord login off.
  DISCORD_CLIENT_ID: z.string().default(''),
  DISCORD_CLIENT_SECRET: z.string().default(''),
  // Must match the redirect registered in the Discord developer portal. Same origin as the site,
  // so the session cookie lands on skystats.cc (Caddy proxies /v1 to the API).
  DISCORD_REDIRECT_URI: z.string().url().default('https://skystats.cc/v1/auth/discord/callback'),
  DISCORD_API_BASE_URL: z.string().url().default('https://discord.com/api/v10'),
  // Shared secret the bot sends as x-bot-key. Empty = bot access off. Never accepted through Cloudflare.
  BOT_API_KEY: z.string().default('').refine((v) => v === '' || v.length >= 32, 'BOT_API_KEY must be at least 32 characters'),

  // SkyBlock patch notes feed for free patch notices (empty = off)
  SKYBLOCK_NEWS_RSS_URL: z.string().default('https://hypixel.net/forums/skyblock-patch-notes.158/index.rss'),

  // Bazaar sales tax used in flip maths (Hypixel's base rate; perks lower it)
  BAZAAR_TAX: z.coerce.number().min(0).max(0.1).default(0.0125),
  // Optional per-item recipe JSON, {id} replaced by the item id (NEU repo format). Empty = off.
  // Check the source's licence before turning this on.
  RECIPES_SOURCE_URL: z.string().default(''),

  // Staff panel: members of STAFF_GUILD_ID with STAFF_ROLE_ID (checked with the bot's token)
  DISCORD_BOT_TOKEN: z.string().default(''),
  STAFF_GUILD_ID: z.string().default(''),
  STAFF_ROLE_ID: z.string().default(''),

  // Ops
  SENTRY_DSN: z.string().default(''), // Sentry or GlitchTip
  METRICS_TOKEN: z.string().default(''), // bearer token Prometheus sends to /metrics
  API_KEY_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(600),
  STRIPE_GIFT_PRICE_PRO: z.string().default(''), // one-off price for one month of Pro (gifts)
  STRIPE_GIFT_PRICE_MAX: z.string().default(''),
  // Optional fixed Stripe price for the guild unlock; without it checkout charges tiers.ts ONE_OFF_GBP inline
  STRIPE_GUILD_PRICE: z.string().default(''),

  BAZAAR_POLL_SECONDS: z.coerce.number().int().min(10).default(30),
  BAZAAR_SNAPSHOT_CRON: z.string().default('0 */2 * * *'), // every 2 hours
  STATUS_POLL_SECONDS: z.coerce.number().int().min(30).default(60),
  // The worker times a request to the public API this often; empty URL = PUBLIC_WEB_URL + /v1/api/status
  API_PROBE_SECONDS: z.coerce.number().int().min(15).default(60),
  API_PROBE_URL: z.string().default(''),
  // Where uploaded mod jars are stored (mount a volume here in production)
  MOD_FILES_DIR: z.string().default('./data/mod-files'),

  // Local development only: /v1/dev/login signs in as a dev account with Max + staff. Never in production.
  DEV_LOGIN: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = parsed.data;
if (config.DEV_LOGIN && config.NODE_ENV === 'production') {
  console.error('DEV_LOGIN=true is not allowed when NODE_ENV=production');
  process.exit(1);
}
export const isDev = config.NODE_ENV === 'development';
/** Local /v1/dev/login (modules/dev). Never on in production. */
export const devLoginEnabled = () => config.DEV_LOGIN && config.NODE_ENV !== 'production';
export const cookieSecure =
  config.SESSION_COOKIE_SECURE === 'auto' ? config.NODE_ENV === 'production' : config.SESSION_COOKIE_SECURE === 'true';
