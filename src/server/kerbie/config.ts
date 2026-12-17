// Kerbie's models and prices (7.2, decisions 1, 2 and 22). Nothing else names a model: 7.6 changes
// these entries, and the provider swap shown on camera is this file plus the provider import.

export interface ChatSettings {
  provider: "anthropic";
  model: string;
  /** How this model turns thinking off: models differ, and the wrong value is a 400 */
  thinking: "between_tools" | "disabled";
  effort: "low";
  maxOutputTokens: number;
}

export const KERBIE_CHAT = {
  provider: "anthropic",
  model: "claude-sonnet-5-5",
  // Thinking off: a guest question needs a clear answer, and thinking delays the first word
  thinking: "between_tools",
  effort: "low",
  maxOutputTokens: 600,
} as const satisfies ChatSettings;

/**
 * Labels each finished question with a topic (7.4b, decision 3): a short, fixed-format answer,
 * so the cheap model (cost rule 5; the topics eval confirms it)
 */
export const KERBIE_TOPICS = {
  model: "claude-haiku-5-5",
  thinking: "disabled",
  maxOutputTokens: 20,
  timeoutMs: 5_000,
} as const;

/**
 * Reserved with each turn for its label (7.4b, decision 7): the topics eval measured about $0.0001 a
 * label on Haiku (16 Dec 2026), so $0.001 leaves the caps unovershootable. A failed label is charged this much.
 */
export const TOPIC_RESERVE_MICROS = 1_000;

/** Each chat model's way of turning thinking off (Sonnet 5.5 refuses "disabled") */
const THINKING_OFF: Readonly<Record<string, ChatSettings["thinking"]>> = {
  "claude-sonnet-5-5": "between_tools",
  "claude-haiku-5-5": "disabled",
};

/** Kerbie's settings on another chat model, for the eval's `--model`; the route always uses KERBIE_CHAT */
export function chatSettingsFor(model: string): ChatSettings {
  const thinking = THINKING_OFF[model];
  if (!thinking) throw new Error(`No chat settings for model ${model}`);
  return { ...KERBIE_CHAT, model, thinking };
}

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
  // Prompts up to 100,000 tokens; Kerbie's are about 3,000
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125 },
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

/**
 * Kerbie's daily limits per user or hashed guest IP (7.3, decision 5). The global cap is a runtime
 * setting (kerbie_settings.daily_cap_micros), so management can raise it without a redeploy.
 */
export const KERBIE_LIMITS = {
  messagesPerDay: 50,
  /** $0.25 a London day, in micro-dollars */
  personalCapMicros: 250_000,
} as const;

/**
 * Upper bounds on each role's cached prefix tokens, for the worst-case reservation (7.3, decision 8;
 * 7.4, decision 12). The guest prefix is the system prompt + knowledge, measured at about 2,800 on
 * 14 Dec 2026. The customer prefix adds the customer prompt and eight tool definitions: the TTFT
 * script's --customer run measured 6,084 on 16 Dec 2026 with 7.5's action tools, so it's that plus
 * 10%, rounded up (7.5, decision 16). A test keeps each above the characters ÷ 4 estimate.
 */
export const PREFIX_TOKENS_MAX = { guest: 3_500, customer: 6_700 } as const;

/** At most 3 model calls a turn (phase.md "Fast"; 7.4, decision 7) */
export const KERBIE_STEP_CAP = 3;

/**
 * An action's failed checks, per customer and tool (7.5, decision 6): the first two get the field
 * errors, the third is sent to the policy page or contact us.
 */
export const KERBIE_ACTION_ATTEMPTS = { max: 3, windowSeconds: 1800 } as const;

/** An upper bound on one step's tool results as fresh input (7.4, decision 7) */
export const TOOL_RESULT_TOKENS_MAX = 2_000;

/** Each tool's time limit (phase.md "Fast"; 7.4, decision 6) */
export const KERBIE_TOOL_TIMEOUT_MS = 2_000;

/**
 * An action tool's (7.5): it checks, prices and writes the proposal in one transaction, a dozen
 * queries where a read tool makes two or three. Cut off after it commits, it would leave a
 * proposal with no card, so it gets longer than a read; the dialog's own price has no limit.
 */
export const KERBIE_ACTION_TIMEOUT_MS = 5_000;
