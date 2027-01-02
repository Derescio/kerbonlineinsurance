import { waitUntil } from "@vercel/functions";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { captcha } from "better-auth/plugins/captcha";
import { oAuthProxy } from "better-auth/plugins/oauth-proxy";
import { twoFactor } from "better-auth/plugins/two-factor";
import { generateRandomString } from "better-auth/crypto";
import { tanstackStartCookies } from "better-auth/tanstack-start";

import { PASSWORD_MAX, PASSWORD_MIN } from "#/features/auth/schemas";
import { QUOTE_SAVE_RULE } from "#/server/data/rate-limit-rules";
import { getDb, type Db } from "#/server/db/client";
import { limit, rateLimitSubject } from "#/server/db/rate-limit";
import { withTx } from "#/server/db/tx";
import { resendSender, type SendEmail } from "#/server/email/send";
import type { EmailTemplate } from "#/server/email/registry";
import { queueEmail } from "#/server/jobs/email";
import { runJob } from "#/server/jobs/runner";
import { getAuthEnv, type AuthEnv } from "#/server/env";
import { saveBundleQuoteFor, saveCarQuoteFor, saveHomeQuoteFor } from "#/server/quote/save";
import { acquisitionInput, DIRECT } from "#/features/quote/acquisition";

import { authLogger } from "./auth-logger";
import { logSafeError } from "./errors";
import { breachedPasswordCheck } from "./breached-password";
import {
  ACCOUNT_EXISTS_CODE,
  ACCOUNT_EXISTS_MESSAGE,
  decideGoogleLink,
  GOOGLE,
  removeUnverifiedPassword,
} from "./linking";
import { authUrls } from "./origins";
import { kerbTwoFactor } from "./two-factor";
import { LOCKOUT_AFTER, LOCKOUT_MS, TRUST_DEVICE_MAX_AGE_S } from "./two-factor-constants";
import { recordSecurityEvent, userIdForEmail, type SecurityEventInput } from "./security-events";

// Better Auth (4.4, plan/phases/04-data-auth/04-better-auth.md; plan/engineering.md section 7).
// Built on first use (getAuth), not at import, so nothing connects to the database or reads the
// auth environment until a request needs it. Tests build their own with createAuth().

export const TERMS_REQUIRED_MESSAGE = "Tick to agree to the terms of use.";

const DAY = 24 * 60 * 60;
/** How long a reset link works: one hour, as frame 06b says */
const RESET_EXPIRES_IN = 60 * 60;
/** How long a verification link works: 6 hours, as frame 07d says (4.4b) */
const VERIFY_EXPIRES_IN = 6 * 60 * 60;

/** Better Auth's answer to a correct password on an unconfirmed email (4.4b) */
export const EMAIL_NOT_VERIFIED = "EMAIL_NOT_VERIFIED";

const isEmailNotVerified = (returned: unknown) =>
  returned instanceof APIError &&
  (returned.body as { code?: string } | undefined)?.code === EMAIL_NOT_VERIFIED;

export interface AuthDeps {
  db: Db;
  env: AuthEnv;
  sendEmail: SendEmail;
  /** Keeps work alive after the response (Vercel's waitUntil); tests await it themselves */
  defer?: (work: Promise<unknown>) => void;
  /** Turnstile on sign-up and reset (decision 3). Off in tests */
  captcha?: boolean;
  /** Have I Been Pwned (engineering.md section 7). Off in tests unless a fetch is given */
  breachCheck?: boolean | { fetchFn: (url: string, init: RequestInit) => Promise<Response> };
  /** Better Auth's limiter (decision 4). Off in tests unless they check it */
  rateLimit?: boolean;
}

export function createAuth(deps: AuthDeps) {
  const { db, env } = deps;
  const urls = authUrls(env);
  const secret = env.BETTER_AUTH_SECRET;
  const record = (event: SecurityEventInput) => recordSecurityEvent(db, secret, event);

  // Emails go after the response: awaiting the send would make "this email has an account"
  // visible from how long the request takes. Since 4.11 each is an email job, queued and run after
  // the response too (spec call 8): Better Auth's own writes are outside our transactions, and an
  // awaited insert would show the same difference. A failed send is retried by the jobs cron; one
  // whose link has expired by then is skipped. Failures are logged, never shown as an error.
  const defer = deps.defer ?? (() => {});
  const deliver = (
    to: string,
    template: EmailTemplate,
    params: Record<string, string>,
    expiresInSeconds?: number,
  ) => {
    const expiresAt = expiresInSeconds ? new Date(Date.now() + expiresInSeconds * 1000) : undefined;
    const work = queueEmail(db, { to, template, params, expiresAt })
      .then((id) => runJob(db, id, { sendEmail: deps.sendEmail, defer }))
      .catch((error: unknown) => {
        console.error("[auth] email job error:", logSafeError(error));
      });
    defer(work);
  };

  const breach = deps.breachCheck ?? true;

  return betterAuth({
    appName: "Kerb",
    baseURL: urls.baseURL,
    secret,
    trustedOrigins: urls.trustedOrigins,
    database: drizzleAdapter(db, { provider: "pg", usePlural: true }),
    // Names and codes only: its default printed a failed query's params, a session token (F-035)
    logger: authLogger,

    user: {
      additionalFields: {
        // Seeded demo data (4.9); every synthetic row hangs off a synthetic user (4.2, decision 10)
        isSynthetic: { type: "boolean", required: false, defaultValue: false, input: false },
        // Set by the server when the sign-up form's terms box was ticked (decision 5)
        termsAcceptedAt: { type: "date", required: false, input: false },
      },
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      // Confirm your email before you can log in (4.4b, replacing 4.4's soft verification).
      // Sign-up doesn't sign in, and a sign-up for a taken email gets the same answer as a new
      // one, so sign-up no longer shows which emails have an account
      requireEmailVerification: true,
      autoSignIn: false,
      onExistingUserSignUp: async ({ user }) => {
        deliver(user.email, "existing_account", {
          name: user.name,
          url: `${urls.baseURL}/login`,
        });
      },
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_EXPIRES_IN,
      sendResetPassword: async ({ user, url }) => {
        deliver(user.email, "reset_password", { name: user.name, url }, RESET_EXPIRES_IN);
      },
      onPasswordReset: async ({ user }, request) => {
        const headers = request?.headers;
        await record({ type: "password_reset", userId: user.id, headers });
        // revokeSessionsOnPasswordReset has ended every session (4.6, call 11)
        await record({ type: "sessions_revoked_on_password_change", userId: user.id, headers });
      },
    },

    emailVerification: {
      sendOnSignUp: true,
      // No sendOnSignIn: it would send an email on every login attempt (up to 10 per 15 minutes)
      // and use up Resend's allowance. Login offers a Resend button instead (3 per 15 minutes)
      autoSignInAfterVerification: true,
      expiresIn: VERIFY_EXPIRES_IN,
      sendVerificationEmail: async ({ user, url }) => {
        deliver(user.email, "verify_email", { name: user.name, url }, VERIFY_EXPIRES_IN);
      },
      afterEmailVerification: async (user, request) => {
        await record({ type: "email_verified", userId: user.id, headers: request?.headers });
      },
    },

    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
      },
    },

    account: {
      accountLinking: {
        enabled: true,
        // Google isn't trusted: an email Google hasn't verified never links (decision 2)
        trustedProviders: [],
        // Better Auth's default refuses to link to an unverified Kerb account; decision 2 links
        // it and removes the unproven password instead (databaseHooks below)
        requireLocalEmailVerified: false,
      },
    },

    session: {
      expiresIn: 7 * DAY,
      // Sliding: refreshed at most once a day of use
      updateAge: DAY,
      cookieCache: { enabled: true, maxAge: 5 * 60 },
      // Stamped by the server when the second step passes (4.6); the browser can't set it
      additionalFields: {
        twoFactorVerifiedAt: { type: "date", required: false, input: false },
      },
    },

    rateLimit: {
      enabled: deps.rateLimit ?? true,
      storage: "database",
      modelName: "authRateLimit",
      window: 60,
      max: 100,
      // decision 4: 15-minute windows, matching frame 02b's "Wait 15 minutes"
      customRules: {
        "/sign-in/email": { window: 15 * 60, max: 10 },
        "/sign-up/email": { window: 15 * 60, max: 5 },
        "/request-password-reset": { window: 15 * 60, max: 3 },
        "/send-verification-email": { window: 15 * 60, max: 3 },
        // 4.6: the code check is the guess surface, so it gets the sign-in limit
        "/two-factor/verify-totp": { window: 15 * 60, max: 10 },
        "/two-factor/verify-backup-code": { window: 15 * 60, max: 10 },
      },
    },

    advanced: {
      // Vercel's own header first: the client can't set it
      ipAddress: { ipAddressHeaders: ["x-vercel-forwarded-for", "x-forwarded-for"] },
      useSecureCookies: urls.baseURL.startsWith("https://"),
    },

    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            // The terms box was checked in hooks.before; record when (decision 5)
            if (ctx?.path === "/sign-up/email") {
              return { data: { ...user, termsAcceptedAt: new Date() } };
            }
          },
          after: async (user, ctx) => {
            const method = ctx?.path?.startsWith("/callback") ? "google" : "password";
            await record({
              type: "sign_up",
              userId: user.id,
              method,
              headers: ctx?.request?.headers,
            });
            // Creating an account mid-quote saves the quote against the new user (5.6, decision
            // 1). Better Auth runs this after its transaction commits, and only for a user it
            // created, so a sign-up for a taken email attaches nothing. The save runs after the
            // response, like the emails, so a new email's answer takes no longer than a taken
            // one's (4.4b). Sign-up never fails because of the quote: the tab still holds it.
            // The journey is never logged
            // The home gate sends its product (5.7); a quote without one is car's, as before. A
            // bundled home gate sends both journeys (5.7b)
            const quote = (
              ctx?.body as
                | {
                    quote?: { acquisition?: unknown } & (
                      | { product?: "car" | "home"; journey?: unknown }
                      | { product: "bundle"; car?: unknown; home?: unknown }
                    );
                  }
                | undefined
            )?.quote;
            if (ctx?.path === "/sign-up/email" && quote) {
              const headers = ctx.request?.headers ?? new Headers();
              const work = (async () => {
                try {
                  const subject = await rateLimitSubject(null, headers, secret);
                  await limit(`quote.save:${subject}`, QUOTE_SAVE_RULE);
                  // Where the visit came from (6.14): missing is direct (a tab from before the
                  // release); a tampered one saves nothing, like a bad journey
                  const sent = acquisitionInput.optional().safeParse(quote.acquisition);
                  if (!sent.success) throw new Error("sign-up quote: invalid acquisition");
                  const acquisition = sent.data ?? DIRECT;
                  await withTx(db, async (tx): Promise<unknown> =>
                    quote.product === "bundle"
                      ? saveBundleQuoteFor(tx, user.id, {
                          car: quote.car,
                          home: quote.home,
                          acquisition,
                        })
                      : quote.product === "home"
                        ? saveHomeQuoteFor(tx, user.id, { journey: quote.journey, acquisition })
                        : saveCarQuoteFor(tx, user.id, { journey: quote.journey, acquisition }),
                  );
                } catch (error) {
                  console.error("[auth] sign-up quote save error:", logSafeError(error));
                }
              })();
              defer(work);
            }
          },
        },
      },
      account: {
        create: {
          before: async (account, ctx) => {
            if (account.providerId !== GOOGLE || !ctx) return;
            const session = await getSessionFromCtx(ctx).catch(() => null);
            const decision = await decideGoogleLink(db, {
              userId: account.userId,
              signedInUserId: session?.user.id ?? null,
            });
            if (decision === "refuse") {
              await record({
                type: "google_link_refused",
                userId: account.userId,
                method: "google",
                headers: ctx.request?.headers,
              });
              throw new APIError("FORBIDDEN", {
                code: ACCOUNT_EXISTS_CODE,
                message: ACCOUNT_EXISTS_MESSAGE,
              });
            }
          },
          after: async (account, ctx) => {
            if (account.providerId !== GOOGLE || !ctx) return;
            const session = await getSessionFromCtx(ctx).catch(() => null);
            const decision = await decideGoogleLink(db, {
              userId: account.userId,
              signedInUserId: session?.user.id ?? null,
            });
            const headers = ctx.request?.headers;
            if (decision === "explicit") {
              await record({
                type: "google_linked",
                userId: account.userId,
                method: "google",
                headers,
              });
            } else if (decision === "replace-unverified") {
              await removeUnverifiedPassword(db, account.userId);
              await record({
                type: "password_removed_on_link",
                userId: account.userId,
                method: "google",
                headers,
              });
            }
          },
        },
      },
    },

    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          if ((ctx.body as Record<string, unknown> | undefined)?.acceptTerms !== true) {
            throw new APIError("BAD_REQUEST", {
              code: "TERMS_REQUIRED",
              message: TERMS_REQUIRED_MESSAGE,
            });
          }
        }
        if (ctx.path === "/sign-out") {
          const session = await getSessionFromCtx(ctx).catch(() => null);
          if (session) {
            await record({
              type: "sign_out",
              userId: session.user.id,
              headers: ctx.request?.headers,
            });
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const headers = ctx.request?.headers;
        const body = ctx.body as Record<string, unknown> | undefined;
        // A successful sign_in is recorded by kerbTwoFactor(), after twoFactor() has decided
        // whether a code is owed (4.6, call 10)
        if (ctx.path === "/sign-in/email") {
          if (isEmailNotVerified(ctx.context.returned)) {
            // Only reached with the right password: Better Auth checks it first (4.4b)
            const userId = await userIdForEmail(db, body?.email);
            await record({ type: "sign_in_unverified", userId, method: "password", headers });
          } else if (ctx.context.returned instanceof APIError) {
            // No email stored: the user id if the address is known, otherwise nothing
            const userId = await userIdForEmail(db, body?.email);
            await record({ type: "sign_in_failed", userId, method: "password", headers });
          }
        }
        if (ctx.path.startsWith("/callback/") && ctx.context.newSession) {
          await record({
            type: "sign_in",
            userId: ctx.context.newSession.user.id,
            method: "google",
            headers,
          });
        }
        if (ctx.path === "/request-password-reset") {
          const userId = await userIdForEmail(db, body?.email);
          if (userId) await record({ type: "password_reset_requested", userId, headers });
        }
      }),
    },

    plugins: [
      // Passwordless accounts (Google only) can enable it without a password; the plugin's own
      // lockout stays. A trusted device skips the code for 30 days
      twoFactor({
        issuer: "Kerb",
        allowPasswordless: true,
        trustDeviceMaxAge: TRUST_DEVICE_MAX_AGE_S,
        // The sign-in lockout; kerbTwoFactor() applies the same to signed-in checks (call 9)
        accountLockout: { maxFailedAttempts: LOCKOUT_AFTER, durationSeconds: LOCKOUT_MS / 1000 },
        // XXXXX-XXXXX in capitals and digits (frame 11c). The plugin's own mix cases, and it
        // compares exactly, so the screens couldn't forgive a code typed in lower case
        backupCodeOptions: {
          customBackupCodesGenerate: () =>
            Array.from({ length: 10 }, () => generateRandomString(10, "A-Z", "0-9")).map(
              (code) => `${code.slice(0, 5)}-${code.slice(5)}`,
            ),
        },
      }),
      // Straight after twoFactor(), so its hooks see what twoFactor()'s did (two-factor.ts)
      kerbTwoFactor({ db, record }),
      ...(breach
        ? [breachedPasswordCheck(typeof breach === "object" ? { fetchFn: breach.fetchFn } : {})]
        : []),
      ...(deps.captcha === false
        ? []
        : [
            captcha({
              provider: "cloudflare-turnstile",
              secretKey: env.TURNSTILE_SECRET_KEY,
              endpoints: ["/sign-up/email", "/request-password-reset"],
            }),
          ]),
      ...(urls.oauthProxy && env.OAUTH_PROXY_SECRET
        ? [oAuthProxy({ ...urls.oauthProxy, secret: env.OAUTH_PROXY_SECRET })]
        : []),
      // Last, so cookies set by server-side auth.api calls reach TanStack Start's response
      tanstackStartCookies(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let auth: Auth | undefined;

export function getAuth(): Auth {
  if (auth) return auth;
  const env = getAuthEnv();
  auth = createAuth({
    db: getDb(),
    env,
    sendEmail: resendSender(env.RESEND_API_KEY, env.EMAIL_FROM),
    defer: waitUntil,
  });
  return auth;
}
