import { z } from "zod";

// The asOf test day (6.3e, decision 12). Outside production, the daily cron route takes
// `?asOf=YYYY-MM-DD` and queues that day's jobs with it in their payload, so the runner hands each
// handler that day's 03:00 UTC as `now`, on the first run and on any retry by the 6-hourly route.
// Only Kerb's clock moves: Stripe still runs in real time. Production ignores it.

const isoDay = z.iso.date();

/** The URL's asOf day, or null: absent, malformed, or in production (logged) */
export function parseAsOf(url: URL, production: boolean): string | null {
  const value = url.searchParams.get("asOf");
  if (value === null) return null;
  if (production) {
    console.warn("[cron] asOf ignored in production");
    return null;
  }
  return isoDay.safeParse(value).success ? value : null;
}

/** 03:00 UTC on the payload's asOf day, as the daily cron runs; null without one */
export function asOfNow(payload: unknown): Date | null {
  const asOf = (payload as { asOf?: unknown } | null)?.asOf;
  return typeof asOf === "string" && isoDay.safeParse(asOf).success
    ? new Date(`${asOf}T03:00:00Z`)
    : null;
}
