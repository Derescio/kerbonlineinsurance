import type { LanguageModelUsage } from "ai";

import type { TurnUsage } from "#/server/data/ai-spend";

import { KERBIE_TOPICS, TOPIC_RESERVE_MICROS, costUsd, modelKey } from "./config";
import { toMicros } from "./cost";
import { replySignals } from "./signals";

// A turn's ai_usage row from what the AI SDK reports at the end (7.3, decisions 1, 4 and 9). The
// reply text goes in only so the code-only signals can be read from it; it never comes out.

export interface TurnEnd {
  /** The whole turn's usage, or null when the SDK reported none (an abort or an early error) */
  usage: LanguageModelUsage | null;
  steps: number;
  finishReason: string | null;
  aborted: boolean;
  errored: boolean;
  text: string;
  /**
   * Each finished step's model and usage (7.6, decision 6): a step may be answered by the role's
   * fallback model, so each is costed at its own price. Unset: the whole turn at the main model.
   */
  stepModels?: readonly StepModel[];
}

export interface StepModel {
  modelId: string;
  usage: LanguageModelUsage;
}

/** The SDK's steps as StepModels: a wrapped step's modelId names the model that answered */
export function stepModelsOf(
  steps: readonly { response: { modelId: string }; usage: LanguageModelUsage }[],
): StepModel[] {
  return steps.map((step) => ({ modelId: step.response.modelId, usage: step.usage }));
}

export interface TurnContext {
  /** The role's configured main model: what an unknown or missing step model is costed at */
  mainModel: string;
  reservedMicros: number;
  userId: string | null;
  actor: TurnUsage["actor"];
  page: string | null;
  ttftMs: number | null;
  latencyMs: number;
  /** The tools that ran this turn, in any order (7.4, decision 8) */
  tools?: readonly string[];
}

function tokens(usage: LanguageModelUsage | null) {
  if (!usage) return { noCache: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const cacheRead = usage.inputTokenDetails.cacheReadTokens ?? 0;
  const cacheWrite = usage.inputTokenDetails.cacheWriteTokens ?? 0;
  const noCache =
    usage.inputTokenDetails.noCacheTokens ??
    Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite);
  return { noCache, cacheRead, cacheWrite, output: usage.outputTokens ?? 0 };
}

function outcome(end: TurnEnd): TurnUsage["outcome"] {
  if (end.aborted) return "aborted";
  if (end.errored) return "error";
  if (end.finishReason === "length") return "length";
  return "ok";
}

export function turnUsage(end: TurnEnd, context: TurnContext): TurnUsage {
  const use = tokens(end.usage);
  const main = context.mainModel;
  const steps = (end.stepModels ?? []).map((step) => ({
    model: modelKey(step.modelId, main),
    usage: step.usage,
  }));
  // No usage reported: charge the worst case it reserved, so the cap never under-counts. The
  // reservation's topic share isn't the chat's: a turn with no label is never billed for one (7.4b)
  const costMicros =
    steps.length > 0
      ? steps.reduce((sum, step) => sum + toMicros(costUsd(step.model, tokens(step.usage))), 0)
      : end.usage
        ? toMicros(costUsd(main, use))
        : Math.max(0, context.reservedMicros - TOPIC_RESERVE_MICROS);
  return {
    userId: context.userId,
    actor: context.actor,
    // The last step's model; a fallback on any step is recorded (7.6, decision 8)
    model: steps.at(-1)?.model ?? main,
    fellBack: steps.some((step) => step.model !== main),
    inputTokens: use.noCache,
    cacheReadTokens: use.cacheRead,
    cacheWriteTokens: use.cacheWrite,
    outputTokens: use.output,
    steps: end.steps,
    tools: [...new Set(context.tools ?? [])].sort(),
    ttftMs: context.ttftMs,
    latencyMs: context.latencyMs,
    costMicros,
    reservedMicros: context.reservedMicros,
    outcome: outcome(end),
    page: context.page,
    ...replySignals(end.text),
  };
}

/**
 * The labelling call's ai_usage row (7.4b, decision 7): task `topic`, on Haiku, with no reservation
 * of its own (the chat row carries it). A failed call is charged the topic reserve, since a timed-out
 * call may still bill tokens; the mock costs nothing.
 */
export function topicUsage(
  label: { usage: LanguageModelUsage | null; failed: boolean },
  context: Pick<TurnContext, "userId" | "actor" | "page">,
  latencyMs: number,
): TurnUsage {
  const use = tokens(label.usage);
  return {
    task: "topic",
    userId: context.userId,
    actor: context.actor,
    model: KERBIE_TOPICS.model,
    inputTokens: use.noCache,
    cacheReadTokens: use.cacheRead,
    cacheWriteTokens: use.cacheWrite,
    outputTokens: use.output,
    steps: 1,
    tools: [],
    ttftMs: null,
    latencyMs,
    costMicros: label.failed
      ? TOPIC_RESERVE_MICROS
      : label.usage
        ? toMicros(costUsd(KERBIE_TOPICS.model, use))
        : 0,
    reservedMicros: 0,
    outcome: label.failed ? "error" : "ok",
    page: context.page,
    dontKnow: false,
    handoff: false,
  };
}
