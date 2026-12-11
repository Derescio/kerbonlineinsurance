import { getAuthEnv } from "#/server/env";

// Turnstile checked on the server for writes outside Better Auth (6.7, decision 5): a review's
// submit and edit. Fails closed: a refusal, an error response, a network failure or no answer in
// 5 seconds all count as a failed check, as Better Auth's captcha plugin does.

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_TIMEOUT_MS = 5000;
export const TURNSTILE_FAILED = "Please complete the check and try again.";

export type TurnstileVerifier = (token: string, remoteIp: string | null) => Promise<boolean>;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function createTurnstileVerifier(deps: {
  secret: () => string;
  fetch: Fetch;
}): TurnstileVerifier {
  return async (token, remoteIp) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);
    try {
      const body = new URLSearchParams({ secret: deps.secret(), response: token });
      if (remoteIp) body.set("remoteip", remoteIp);
      const response = await deps.fetch(SITEVERIFY_URL, {
        method: "POST",
        body,
        signal: controller.signal,
      });
      if (!response.ok) return false;
      const result = (await response.json()) as { success?: unknown };
      return result.success === true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
}

/** The real check, with the environment's secret */
export const verifyTurnstile: TurnstileVerifier = createTurnstileVerifier({
  secret: () => getAuthEnv().TURNSTILE_SECRET_KEY,
  fetch: (url, init) => fetch(url, init),
});

let override: TurnstileVerifier | null = null;

export function getTurnstileVerifier(): TurnstileVerifier {
  return override ?? verifyTurnstile;
}

/** For tests, like setObjectStore: null restores the real check */
export function setTurnstileVerifier(verifier: TurnstileVerifier | null): void {
  override = verifier;
}

/** The caller's address as Vercel forwards it, for Cloudflare's `remoteip` */
export function clientIp(headers: Headers): string | null {
  const first = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return first || null;
}
