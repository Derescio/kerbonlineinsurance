// Kerbie's models and prices (7.2, decisions 1, 2 and 22). Nothing else names a model: 7.6 changes
// these entries, and the provider swap shown on camera is this file plus the provider import.

export interface ChatSettings {
  provider: "anthropic";
  model: string;
  /**
   * How this model thinks: off by default (models differ in how, and the wrong value is a 400), or
   * "adaptive" where a role asks for it in KERBIE_MODELS
   */
  thinking: "between_tools" | "disabled" | "adaptive";
  effort: "low" | "medium";
  maxOutputTokens: number;
}

/** What every chat model shares: thinking differs per model (THINKING_OFF) */
const CHAT_DEFAULTS = {
  provider: "anthropic",
  effort: "low",
  maxOutputTokens: 600,
} as const;

/**
 * Each role's chat model (7.6, decisions 1 to 3, 5 and 7): the main model, the same-provider model
 * that answers when the main one fails before its first chunk (or null for none), and the main
 * model's own first-chunk limit (null: it falls back on errors only). A change here is a PR backed
 * by an eval run (eval-models-7.6.md); there's no runtime router.
 */
export const KERBIE_MODELS = {
  // eval-models-7.6.md: Haiku passes the guest bar at about 1/20 of Sonnet's cost; Sonnet, which
  // also passes, answers if Haiku fails before its first chunk or is silent for 4 s
  guest: { main: "claude-haiku-5-5", fallback: "claude-sonnet-5-5", firstChunkMs: 4_000 },
  // Haiku fails the customer bar (injection, grounding, answers 75%): Sonnet, and no fallback, so a
  // provider failure is the panel's honest error and retry (decision 3). It thinks adaptively:
  // between_tools left it no thinking before the first tool, so it reasoned in text the panel
  // showed ("Dates check out: born 1996…") on 19 of 66 tool runs (follow-up to #177)
  customer: {
    main: "claude-sonnet-5-5",
    fallback: null,
    firstChunkMs: null,
    mainThinking: "adaptive",
    // At low effort, adaptive thinking almost never thought (output tokens unchanged, 20 of 66 tool
    // runs still opened with text): medium so it does
    mainEffort: "medium",
  },
} as const satisfies Record<
  "guest" | "customer",
  {
    main: string;
    fallback: string | null;
    firstChunkMs: number | null;
    /** The main model's thinking, when not its THINKING_OFF default */
    mainThinking?: ChatSettings["thinking"];
    /** The main model's effort, when not the chat default */
    mainEffort?: ChatSettings["effort"];
  }
>;

export interface RoleModels {
  main: ChatSettings;
  fallback: ChatSettings | null;
  firstChunkMs: number | null;
}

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
export const THINKING_OFF: Readonly<Record<string, ChatSettings["thinking"]>> = {
  "claude-sonnet-5-5": "between_tools",
  "claude-haiku-5-5": "disabled",
};

/** Kerbie's settings on a chat model */
export function chatSettingsFor(model: string): ChatSettings {
  const thinking = THINKING_OFF[model];
  if (!thinking) throw new Error(`No chat settings for model ${model}`);
  return { ...CHAT_DEFAULTS, model, thinking };
}

/**
 * A role's models. The eval's `--model` overrides the main model, with no fallback and no timeout of
 * its own: the eval measures one model (7.6, decision 9).
 */
export function roleModels(role: "guest" | "customer", override?: string): RoleModels {
  if (override) return { main: chatSettingsFor(override), fallback: null, firstChunkMs: null };
  const config: {
    main: string;
    fallback: string | null;
    firstChunkMs: number | null;
    mainThinking?: ChatSettings["thinking"];
    mainEffort?: ChatSettings["effort"];
  } = KERBIE_MODELS[role];
  const main = chatSettingsFor(config.main);
  return {
    main: {
      ...main,
      ...(config.mainThinking ? { thinking: config.mainThinking } : {}),
      ...(config.mainEffort ? { effort: config.mainEffort } : {}),
    },
    fallback: config.fallback ? chatSettingsFor(config.fallback) : null,
    firstChunkMs: config.firstChunkMs,
  };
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

/**
 * The PRICES key for a model id a response reported: Anthropic may report a dated id
 * (claude-sonnet-5-5-20261201), and the mock reports its own. Anything unknown is `otherwise`, the
 * role's main model, so settling a turn never throws on a price (7.6, decision 6).
 */
export function modelKey(modelId: string, otherwise: string): string {
  if (PRICES[modelId]) return modelId;
  const match = Object.keys(PRICES)
    .filter((key) => modelId.startsWith(`${key}-`))
    .sort((a, b) => b.length - a.length)[0];
  return match ?? otherwise;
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
  /**
   * $0.75 a London day, in micro-dollars (7.6, decision 11; Damion, 20 Dec 2026). A customer turn
   * reserves about $0.085 first, so $0.25 stopped a customer making changes after about 13 messages;
   * 50 change-heavy turns cost about $0.74 with the reservation (eval-models-7.6.md)
   */
  personalCapMicros: 750_000,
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
