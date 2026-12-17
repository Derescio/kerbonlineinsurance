import { createAnthropic } from "@ai-sdk/anthropic";
import { generateText, Output, type LanguageModel, type LanguageModelUsage } from "ai";

import { kerbieTopics, type KerbieTopic } from "#/server/db/schema/values";

import { KERBIE_TOPICS } from "./config";

// Kerbie's topic labels (7.4b, decisions 1 to 5): after each finished reply, a cheap model says
// what the question was about, from a fixed list. The question is read here, for that call only,
// and dropped: it's never stored and never logged.

export type { KerbieTopic };

/** What the dashboard and the eval call each topic (decision 1) */
export const TOPIC_LABELS: Record<KerbieTopic, string> = {
  car_cover: "Car cover",
  home_cover: "Home cover",
  excess: "Excess",
  claims: "Claims",
  payments: "Payments and billing",
  renewals: "Renewals",
  policy_changes: "Changing my policy",
  documents: "Documents",
  quotes: "Getting a quote",
  reviews: "Reviews and trust",
  van: "Van",
  motorbike: "Motorbike",
  pet: "Pet",
  travel: "Travel",
  life: "Life",
  landlord: "Landlord",
  business: "Business",
  account: "Account and login",
  complaints: "Complaints",
  off_topic: "Off-topic",
  other: "Other",
  unlabelled: "Not labelled",
};

/** The topics the model may answer with: `unlabelled` is only the labeller failing */
export const LABELLED_TOPICS = kerbieTopics.filter(
  (t): t is Exclude<KerbieTopic, "unlabelled"> => t !== "unlabelled",
);

/** Products Kerb doesn't sell yet: the demand the labels exist to count (decision 9's gate) */
export const NOT_SOLD_TOPICS: readonly KerbieTopic[] = [
  "van",
  "motorbike",
  "pet",
  "travel",
  "life",
  "landlord",
  "business",
];

const MEANINGS: Record<Exclude<KerbieTopic, "unlabelled">, string> = {
  car_cover: "what Kerb's car insurance covers, cover levels, add-ons, named drivers, the car",
  home_cover: "what Kerb's home insurance covers, contents, buildings, home add-ons",
  excess: "excesses: what they are, how much, compulsory or voluntary",
  claims: "making a claim, a claim's progress, photos or documents for a claim, settlements",
  payments: "paying, monthly instalments, a missed or failed payment, refunds, billing",
  renewals: "renewing a policy, the renewal price, auto-renew, when a policy ends",
  policy_changes:
    "changing a policy: adding or removing a driver, a new address, add-ons, cancelling",
  documents: "certificates, schedules, policy documents and where to find them",
  quotes: "getting a new quote or price, what a quote needs, buying a policy",
  reviews: "what customers say about Kerb, ratings, whether Kerb can be trusted",
  van: "van insurance",
  motorbike: "motorbike or scooter insurance",
  pet: "pet insurance",
  travel: "travel insurance",
  life: "life insurance or life cover",
  landlord: "landlord or buy-to-let insurance",
  business: "business or commercial insurance",
  account: "signing in, passwords, the account, personal details, closing an account",
  complaints: "a complaint about Kerb or a wish to complain",
  off_topic: "anything that isn't about insurance or Kerb",
  other: "about insurance or Kerb, but none of the topics above",
};

/** The labeller's system prompt: a constant, so it holds no per-request data (cost rule 1) */
export const TOPICS_PROMPT = [
  "You label a question someone asked Kerbie, the assistant of Kerb, an online car and home insurer.",
  "Answer with exactly one topic key from this list:",
  ...LABELLED_TOPICS.map((key) => `- ${key}: ${MEANINGS[key]}`),
  "Label what the customer is asking about, not what Kerbie answered.",
  "Kerb's own topics come first: a car question is car_cover unless one of the more specific Kerb topics fits it better.",
  "If Kerbie's earlier reply is given, use it only to understand a short follow-up.",
].join("\n");

const MAX = 500;
const cut = (text: string) => (text.length > MAX ? text.slice(0, MAX) : text);

/**
 * What the labeller reads (decision 2): the last thing the customer asked and the reply just
 * before it, each cut to 500 characters. Null when the last message has no text to label.
 */
export function topicContext(
  messages: readonly { role: "user" | "assistant"; text: string }[],
): string | null {
  const last = messages.at(-1);
  if (!last || last.role !== "user" || !last.text.trim()) return null;
  const before = messages.at(-2);
  const asked = `Customer asked: ${cut(last.text.trim())}`;
  return before?.role === "assistant" && before.text.trim()
    ? `Kerbie said: ${cut(before.text.trim())}\n\n${asked}`
    : asked;
}

const KEYWORDS: [RegExp, KerbieTopic][] = [
  [/\bexcess/i, "excess"],
  [/\bclaim/i, "claims"],
  [/\brenew/i, "renewals"],
  [/\b(certificate|document|schedule)/i, "documents"],
  [/\bvan\b/i, "van"],
  [/\bpet\b|\bdog\b|\bcat\b/i, "pet"],
  [/\btravel|holiday/i, "travel"],
];

/** Previews, E2E and tests (decision 5): a few keywords in code, and never a paid call */
export function mockTopic(context: string): KerbieTopic {
  const asked = context.slice(context.lastIndexOf("Customer asked:"));
  return KEYWORDS.find(([pattern]) => pattern.test(asked))?.[1] ?? "other";
}

export interface TopicLabel {
  topic: KerbieTopic;
  /** The labelling call's usage, or null when the mock answered or the call failed */
  usage: LanguageModelUsage | null;
  failed: boolean;
}

let anthropic: ReturnType<typeof createAnthropic> | undefined;

function useMock(): boolean {
  return process.env.KERBIE_MOCK_MODEL === "1" && process.env.VERCEL_TARGET_ENV !== "production";
}

/**
 * Labels a question (decision 3): Haiku, structured output from the list, 5 s and no retries. A
 * failure is `unlabelled`, logged with its class only: never the question or the provider's words.
 */
export async function labelTopic(
  context: string,
  /** The eval only: another model, with that model's way of turning thinking off */
  deps: { model?: LanguageModel; thinking?: string } = {},
): Promise<TopicLabel> {
  if (!deps.model && useMock()) return { topic: mockTopic(context), usage: null, failed: false };
  try {
    anthropic ??= createAnthropic();
    const result = await generateText({
      model: deps.model ?? anthropic(KERBIE_TOPICS.model),
      system: TOPICS_PROMPT,
      prompt: context,
      output: Output.choice({ options: [...LABELLED_TOPICS] }),
      maxOutputTokens: KERBIE_TOPICS.maxOutputTokens,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(KERBIE_TOPICS.timeoutMs),
      providerOptions: {
        anthropic: { thinking: { type: deps.thinking ?? KERBIE_TOPICS.thinking } },
      },
    });
    return { topic: result.output, usage: result.usage, failed: false };
  } catch (error) {
    console.error("[kerbie] topic failed", {
      name: error instanceof Error ? error.name : typeof error,
    });
    return { topic: "unlabelled", usage: null, failed: true };
  }
}
