// Kerbie's models and prices (7.2, decisions 1, 2 and 22). Nothing else names a model: 7.6 changes
// these entries, and the provider swap shown on camera is this file plus the provider import.

export const KERBIE_CHAT = {
  provider: "anthropic",
  model: "claude-sonnet-5-5",
  // Thinking off: a guest question needs a clear answer, and thinking delays the first word
  thinking: "between_tools",
  effort: "low",
  maxOutputTokens: 600,
} as const;

/** Grades eval answers (7.2, decision 23). Advisory only, and never Kerbie's own model */
export const KERBIE_JUDGE = {
  provider: "anthropic",
  model: "claude-opus-5-5",
  effort: "medium",
} as const;

export interface ModelPrice {
  /** USD per million tokens */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
}

/** Anthropic's prices, checked 14 Dec 2026 */
export const PRICES: Readonly<Record<string, ModelPrice>> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5 },
};

export interface TokenUse {
  noCache: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export function costUsd(model: string, use: TokenUse): number {
  const price = PRICES[model];
  if (!price) throw new Error(`No price for model ${model}`);
  return (
    (use.noCache * price.input +
      use.cacheRead * price.cacheRead +
      use.cacheWrite * price.cacheWrite5m +
      use.output * price.output) /
    1_000_000
  );
}
