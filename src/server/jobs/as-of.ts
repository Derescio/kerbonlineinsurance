import { z } from "zod";

// The asOf test day (6.3e, decision 12). Outside production, the daily cron route takes
// `?asOf=YYYY-MM-DD&policy=KRB-…` and queues only the renewals job, for that one policy, with both
// in its payload, so the runner hands it that day's 03:00 UTC as `now`, on the first run and on any
// retry by the 6-hourly route. Only Kerb's clock moves: Stripe still runs in real time. Production
// ignores it.

const isoDay = z.iso.date();

const policyReference = /^KRB-\d{6}$/;

export interface AsOfRun {
  asOf: string;
  /** The one policy the test day renews: a test never runs across everyone on a shared database */
  policy: string;
}

/**
 * The URL's test day and the policy it tests, or null: absent, malformed, without a policy, or in
 * production (logged). Learned in the first E2E: on `dev`, a test day across every policy offered
 * renewals to hundreds of others.
 */
export function parseAsOf(url: URL, production: boolean): AsOfRun | null {
  const asOf = url.searchParams.get("asOf");
  if (asOf === null) return null;
  if (production) {
    console.warn("[cron] asOf ignored in production");
    return null;
  }
  const policy = url.searchParams.get("policy") ?? "";
  if (!isoDay.safeParse(asOf).success || !policyReference.test(policy)) return null;
  return { asOf, policy };
}

/** The policy an asOf test run is scoped to; null for a real day's run */
export function asOfPolicy(payload: unknown): string | null {
  const policy = (payload as { policy?: unknown } | null)?.policy;
  return typeof policy === "string" && policyReference.test(policy) ? policy : null;
}

/** 03:00 UTC on the payload's asOf day, as the daily cron runs; null without one */
export function asOfNow(payload: unknown): Date | null {
  const asOf = (payload as { asOf?: unknown } | null)?.asOf;
  return typeof asOf === "string" && isoDay.safeParse(asOf).success
    ? new Date(`${asOf}T03:00:00Z`)
    : null;
}
