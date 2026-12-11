import { z } from "zod";

import { AuditKeyError, parseKeys, type AuditKeys } from "#/server/audit/chain";

// Server-only environment, validated once at startup so a missing variable fails fast.
// Later phases add: ANTHROPIC_API_KEY, OPENAI_API_KEY. Auth's variables are below (getAuthEnv),
// then CRON_SECRET and R2's (getR2Env).
export const envSchema = z.object({
  PUBLIC_CACHE_SECONDS: z.coerce.number().int().nonnegative().default(300),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid server environment:\n${problems}`);
  }
  return result.data;
}

export const env = parseEnv();

// Auth, email and Turnstile (4.4). Validated on first use rather than at import, so pages that
// never touch auth (the CDN-cached landing page, /system) don't need them, the same way getDb()
// reads DATABASE_URL.
// Values are trimmed: a stray space or tab pasted into Vercel would otherwise break a key
export const authEnvSchema = z.object({
  BETTER_AUTH_SECRET: z.string().trim().min(32, "use `openssl rand -base64 32`"),
  // Set on Production and Staging; Preview builds it from VERCEL_URL, so it's unset there
  BETTER_AUTH_URL: z.string().trim().pipe(z.url()).optional(),
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
  RESEND_API_KEY: z.string().trim().min(1),
  EMAIL_FROM: z.string().trim().min(3),
  TURNSTILE_SECRET_KEY: z.string().trim().min(1),
  // Shared by Staging and Preview only: seals the Google round trip through staging (oAuthProxy)
  OAUTH_PROXY_SECRET: z.string().trim().min(32).optional(),
  // Set by Vercel. VERCEL_TARGET_ENV is "production", "preview" or a custom environment's name
  // ("staging"); VERCEL_ENV says "preview" for custom environments too, so it can't tell them apart.
  VERCEL_TARGET_ENV: z.string().trim().optional(),
  VERCEL_URL: z.string().trim().optional(),
  // A preview's branch link (`…-git-<branch>-…`), the one Vercel posts on the PR (5.7)
  VERCEL_BRANCH_URL: z.string().trim().optional(),
});

export type AuthEnv = z.infer<typeof authEnvSchema>;

let authEnv: AuthEnv | undefined;

export function getAuthEnv(source: Record<string, string | undefined> = process.env): AuthEnv {
  if (authEnv && source === process.env) return authEnv;
  const result = authEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid auth environment (.env.example, "Auth (4.4)"):\n${problems}`);
  }
  if (source === process.env) authEnv = result.data;
  return result.data;
}

// Audit HMAC keys (4.5b). Validated on first use, like getAuthEnv. Cached on the raw pair of
// strings rather than on process.env identity, so a changed value (a rotation, or a test) is seen
// and a missing key always throws.
// Named so logSafeError records "AuditConfigError" rather than a bare "Error"
export class AuditConfigError extends Error {
  override name = "AuditConfigError";
  constructor(reason: string) {
    // The reason names a version or a setting, never key material
    super(`Invalid audit environment (.env.example, "Audit (4.5b)"): ${reason}`);
  }
}

let auditCache:
  | { raw: string | undefined; active: string | undefined; keys: AuditKeys }
  | undefined;

export function getAuditEnv(source: Record<string, string | undefined> = process.env): AuditKeys {
  const raw = source.AUDIT_HMAC_KEYS;
  const active = source.AUDIT_HMAC_ACTIVE_VERSION;
  if (auditCache && auditCache.raw === raw && auditCache.active === active) {
    return auditCache.keys;
  }
  try {
    const keys = parseKeys(raw, active);
    auditCache = { raw, active, keys };
    return keys;
  } catch (error) {
    if (error instanceof AuditKeyError) {
      // The reason names a version or a setting, never key material
      throw new AuditConfigError(error.reason);
    }
    throw error;
  }
}

// The Vercel Cron secret (4.7, call 14). Vercel sends it as `Authorization: Bearer <CRON_SECRET>`.
// Read on use, like getAuthEnv, so only the cron route needs it. Named so logSafeError records it.
export class CronConfigError extends Error {
  override name = "CronConfigError";
  constructor() {
    super('CRON_SECRET is not set (.env.example, "Cron (4.7)")');
  }
}

export function getCronSecret(source: Record<string, string | undefined> = process.env): string {
  const secret = source.CRON_SECRET?.trim();
  if (!secret) throw new CronConfigError();
  return secret;
}

// The 6.13 import endpoint's pipeline key hashes (decision 1): comma-separated lowercase hex SHA-256
// of the plain key, two during a swap. Pasting into Vercel can add spaces, newlines or capitals, so
// each entry is trimmed and lower-cased; anything else that isn't a hash is dropped. Unset gives []
// and the endpoint then refuses every request: it fails closed rather than throwing.
export function getPipelineKeyHashes(
  source: Record<string, string | undefined> = process.env,
): string[] {
  return (source.IMPORTS_PIPELINE_KEY_HASHES ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => /^[0-9a-f]{64}$/.test(entry));
}

// Cloudflare R2 (4.10): one private bucket and one scoped token per environment. Read on use, like
// getCronSecret, so only uploads need them. The message names variables, never their values.
export class R2ConfigError extends Error {
  override name = "R2ConfigError";
  constructor(problems: string[]) {
    super(`Invalid R2 environment (.env.example, "Uploads (4.10)"): ${problems.join(", ")}`);
  }
}

export interface R2Env {
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET: string;
}

const R2_ACCOUNT = /^[0-9a-f]{32}$/;

export function getR2Env(source: Record<string, string | undefined> = process.env): R2Env {
  const read = (name: keyof R2Env) => source[name]?.trim() ?? "";
  const env: R2Env = {
    R2_ACCOUNT_ID: read("R2_ACCOUNT_ID"),
    R2_ACCESS_KEY_ID: read("R2_ACCESS_KEY_ID"),
    R2_SECRET_ACCESS_KEY: read("R2_SECRET_ACCESS_KEY"),
    R2_BUCKET: read("R2_BUCKET"),
  };
  const problems = (Object.keys(env) as (keyof R2Env)[])
    .filter((name) => !env[name])
    .map((name) => `${name} is not set`);
  if (env.R2_ACCOUNT_ID && !R2_ACCOUNT.test(env.R2_ACCOUNT_ID)) {
    problems.push("R2_ACCOUNT_ID is not 32 hex characters");
  }
  if (problems.length > 0) throw new R2ConfigError(problems);
  return env;
}

// Stripe (5.6b): test mode only, one sandbox and one set of keys for every environment. Read on
// use, like getCronSecret, so only payment code needs them. The message names variables, never
// their values. The publishable key is read in the browser from VITE_PUBLIC_STRIPE_PUBLISHABLE_KEY.
export class StripeConfigError extends Error {
  override name = "StripeConfigError";
  constructor(problem: string) {
    super(`Invalid Stripe environment (.env.example, "Stripe (5.6b)"): ${problem}`);
  }
}

export interface StripeEnv {
  secretKey: string;
  webhookSecret: string;
  testClocks: boolean;
}

export function getStripeEnv(source: Record<string, string | undefined> = process.env): StripeEnv {
  const secretKey = source.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!secretKey) throw new StripeConfigError("STRIPE_SECRET_KEY is not set");
  return {
    secretKey,
    // Only the webhook route needs it, so a missing value is checked there, not here
    webhookSecret: source.STRIPE_WEBHOOK_SECRET?.trim() ?? "",
    // Switches on Stripe test clocks for the monthly-payment demo and e2e; off unless "true"
    testClocks: source.STRIPE_TEST_CLOCKS?.trim() === "true",
  };
}
