// Better Auth's rate limits (4.4 decision 4, 4.6), scaled up on Vercel previews only (8.1b):
// E2E sends every request from one runner's IP. `scale` comes from limitScale() in
// src/server/db/rate-limit.ts, so the app's own limits and these rise together.

interface Rule {
  window: number;
  max: number;
}

const FIFTEEN_MINUTES = 15 * 60;

/** The real limits: 15-minute windows, matching frame 02b's "Wait 15 minutes" */
export const AUTH_RATE_RULES: Readonly<Record<string, Rule>> = {
  "/sign-in/email": { window: FIFTEEN_MINUTES, max: 10 },
  "/sign-up/email": { window: FIFTEEN_MINUTES, max: 5 },
  "/request-password-reset": { window: FIFTEEN_MINUTES, max: 3 },
  "/send-verification-email": { window: FIFTEEN_MINUTES, max: 3 },
  // 4.6: the code check is the guess surface, so it gets the sign-in limit
  "/two-factor/verify-totp": { window: FIFTEEN_MINUTES, max: 10 },
  "/two-factor/verify-backup-code": { window: FIFTEEN_MINUTES, max: 10 },
};

/** Every other auth path: 100 a minute */
export const AUTH_DEFAULT_RULE: Rule = { window: 60, max: 100 };

export function authRateLimit(scale: number): {
  window: number;
  max: number;
  customRules: Record<string, Rule>;
} {
  const customRules = Object.fromEntries(
    Object.entries(AUTH_RATE_RULES).map(([path, rule]) => [
      path,
      { ...rule, max: rule.max * scale },
    ]),
  );
  return { window: AUTH_DEFAULT_RULE.window, max: AUTH_DEFAULT_RULE.max * scale, customRules };
}
