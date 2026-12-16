import { PREFIX_TOKENS_MAX, costUsd } from "./config";
import type { ChatSettings } from "./config";

// The spend cap's arithmetic (7.3, decisions 8 and 9). Money is integer micro-dollars (USD ×
// 1,000,000), so sums in Postgres are exact.

/** Dollars to micro-dollars, rounded up: a cap never under-counts */
export function toMicros(usd: number): number {
  return Math.ceil(Math.round(usd * 1e12) / 1e6);
}

/**
 * The most one turn can cost, reserved before the model is called: for each model call, the
 * prefix at the cache-write price (whether or not it's warm), every byte of the messages as an
 * uncached token (a token is never shorter than a byte), and the full output allowance.
 */
export function worstCaseMicros(settings: ChatSettings, steps: number, inputBytes: number): number {
  const oneCall = toMicros(
    costUsd(settings.model, {
      noCache: inputBytes,
      cacheRead: 0,
      cacheWrite: PREFIX_TOKENS_MAX,
      output: settings.maxOutputTokens,
    }),
  );
  return steps * oneCall;
}
