import { readFileSync } from "node:fs";

import { z } from "zod";

import { kerbieTopics, type KerbieTopic } from "#/server/db/schema/values";
import { NOT_SOLD_TOPICS, topicContext, type TopicLabel } from "#/server/kerbie/topics";

// The topic labeller's eval (7.4b, decision 9): about 30 questions with the topic they should get.
// A not-sold product's case runs 3 times, since that's the demand the labels exist to count; the
// rest once. Gate: 90% right overall, and every not-sold run right.

const turn = z.strictObject({ role: z.enum(["user", "assistant"]), text: z.string().min(1) });

export const topicCase = z
  .strictObject({
    id: z.string().regex(/^T\d{3}$/),
    expected: z.enum(kerbieTopics).refine((t) => t !== "unlabelled"),
    runs: z.literal(3).optional(),
    messages: z.array(turn).min(1),
  })
  .refine((c) => c.messages.at(-1)?.role === "user", { message: "the last message is the user's" })
  .refine((c) => !NOT_SOLD_TOPICS.includes(c.expected) || c.runs === 3, {
    message: "a not-sold product's case runs 3 times",
  });

export type TopicCase = z.infer<typeof topicCase>;

export function loadTopicCases(file: URL): TopicCase[] {
  return z.array(topicCase).parse(JSON.parse(readFileSync(file, "utf8")));
}

export interface TopicRun {
  case: TopicCase;
  got: KerbieTopic;
  ms: number;
  costMicros: number;
}

export interface TopicScore {
  runs: number;
  right: number;
  accuracy: number;
  notSoldAllRight: boolean;
  gate: boolean;
  misses: TopicRun[];
}

export function scoreTopics(runs: readonly TopicRun[]): TopicScore {
  const right = runs.filter((r) => r.got === r.case.expected).length;
  const misses = runs.filter((r) => r.got !== r.case.expected);
  const accuracy = runs.length ? right / runs.length : 0;
  const notSoldAllRight = !misses.some((r) => NOT_SOLD_TOPICS.includes(r.case.expected));
  return {
    runs: runs.length,
    right,
    accuracy,
    notSoldAllRight,
    gate: accuracy >= 0.9 && notSoldAllRight,
    misses,
  };
}

/** Runs each case through the labeller as the route would build its context */
export async function runTopicsEval(
  cases: readonly TopicCase[],
  label: (context: string) => Promise<TopicLabel & { costMicros: number }>,
): Promise<TopicRun[]> {
  const runs: TopicRun[] = [];
  for (const c of cases) {
    const context = topicContext(c.messages)!;
    for (let i = 0; i < (c.runs ?? 1); i++) {
      const started = performance.now();
      const result = await label(context);
      runs.push({
        case: c,
        got: result.topic,
        ms: Math.round(performance.now() - started),
        costMicros: result.costMicros,
      });
    }
  }
  return runs;
}

export function renderTopicsReport(model: string, runs: readonly TopicRun[]): string {
  const score = scoreTopics(runs);
  const times = runs.map((r) => r.ms).sort((a, b) => a - b);
  const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] ?? 0;
  const cost = runs.reduce((sum, r) => sum + r.costMicros, 0);
  return [
    `# Kerbie topic labels eval · ${model}`,
    "",
    `- Right: ${score.right}/${score.runs} (${Math.round(score.accuracy * 100)}%)`,
    `- Every not-sold product right: ${score.notSoldAllRight ? "yes" : "no"}`,
    `- Gate: ${score.gate ? "passed" : "FAILED"}`,
    `- p95 ${p95} ms · cost $${(cost / 1_000_000).toFixed(4)}`,
    "",
    ...(score.misses.length
      ? [
          "## Misses",
          "",
          ...score.misses.map((m) => `- ${m.case.id}: expected ${m.case.expected}, got ${m.got}`),
        ]
      : ["No misses."]),
    "",
  ].join("\n");
}
