import { costUsd } from "./config";
import type { ChatSettings, RoleModels } from "./config";

// The spend cap's arithmetic (7.3, decisions 8 and 9). Money is integer micro-dollars (USD ×
// 1,000,000), so sums in Postgres are exact.

/** Dollars to micro-dollars, rounded up: a cap never under-counts */
export function toMicros(usd: number): number {
  return Math.ceil(Math.round(usd * 1e12) / 1e6);
}

/**
 * The most one turn can cost, reserved before the model is called: for each model call, the
 * prefix at the cache-write price (whether or not it's warm), every byte of the messages as an
 * uncached token (a token is never shorter than a byte), and the full output allowance. Every
 * step after the first also reads the tool results so far as fresh input (7.4, decision 29).
 */
export function worstCaseMicros(
  settings: ChatSettings,
  steps: number,
  inputBytes: number,
  prefixTokens: number,
  toolResultTokens = 0,
): number {
  let total = 0;
  for (let step = 0; step < steps; step++) {
    total += toMicros(
      costUsd(settings.model, {
        noCache: inputBytes + step * toolResultTokens,
        cacheRead: 0,
        cacheWrite: prefixTokens,
        output: settings.maxOutputTokens,
      }),
    );
  }
  return total;
}

/**
 * What a turn reserves (7.6, decision 6): any step may be answered by the role's fallback model, so
 * the dearer of the two models' worst cases, and the caps still can't be overshot (7.3)
 */
export function turnReserveMicros(
  models: RoleModels,
  steps: number,
  inputBytes: number,
  prefixTokens: number,
  toolResultTokens = 0,
): number {
  return Math.max(
    worstCaseMicros(models.main, steps, inputBytes, prefixTokens, toolResultTokens),
    models.fallback
      ? worstCaseMicros(models.fallback, steps, inputBytes, prefixTokens, toolResultTokens)
      : 0,
  );
}
