import type { LanguageModelUsage } from "ai";

import type { TurnUsage } from "#/server/data/ai-spend";

import { costUsd } from "./config";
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
}

export interface TurnContext {
  model: string;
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
  // No usage reported: charge the worst case it reserved, so the cap never under-counts
  const costMicros = end.usage ? toMicros(costUsd(context.model, use)) : context.reservedMicros;
  return {
    userId: context.userId,
    actor: context.actor,
    model: context.model,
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
