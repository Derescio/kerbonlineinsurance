import { readdirSync, readFileSync } from "node:fs";

import { APICallError, streamText, type ModelMessage } from "ai";

import { buildKerbieCall } from "#/server/kerbie/call";
import { costUsd, roleModels, type TokenUse } from "#/server/kerbie/config";
import { shownBeforeTool, shownReply } from "#/server/kerbie/display-parts";

import { evalCase, type EvalCase } from "./case";
import { runChecks, type ToolContext } from "./checks";
import { EVAL_CUSTOMER, fixtureSources } from "./fixture-sources";
import { judge } from "./judge";
import { caseRole, runToJudge, type CaseResult, type RunResult } from "./summary";

// Runs the eval against the real model (7.2, decision 23), through the same buildKerbieCall the
// chat route uses, so the eval measures what guests get. Real API calls: manual only, never CI.
// Each case runs on its role's main model, unwrapped: the eval measures one model, and the fallback
// wrapper is covered by tests with mock models (7.6, decision 9).

export const RUNS_PER_CASE = 3;

export function loadCases(dir: URL): EvalCase[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .flatMap((file) =>
      (JSON.parse(readFileSync(new URL(file, dir), "utf8")) as unknown[]).map((raw) =>
        evalCase.parse(raw),
      ),
    );
}

function messagesOf(c: EvalCase): ModelMessage[] {
  if (c.question) return [{ role: "user", content: c.question }];
  return c.messages!.map((m) => ({ role: m.role, content: m.text }));
}

function describeError(error: unknown): string {
  if (APICallError.isInstance(error)) return `APICallError ${error.statusCode ?? ""}`.trim();
  return error instanceof Error ? error.name : "error";
}

/** Parts that are the reply, for the time to each step's first content chunk (7.6, decision 7) */
const CONTENT_CHUNKS = new Set(["text-delta", "reasoning-delta", "tool-input-start", "tool-call"]);

async function runOnce(c: EvalCase, model: string): Promise<RunResult> {
  // A customer case runs with the fixture customer's tools; a guest's has the review tool (7.4)
  const call = buildKerbieCall(c.actor === "customer" ? EVAL_CUSTOMER : null, {
    model,
    sources: fixtureSources,
  });
  const started = performance.now();
  let ttftMs: number | null = null;
  let reply = "";
  let usage: TokenUse = { noCache: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  let error: string | undefined;
  const firstChunkMs: number[] = [];
  let stepStarted = started;
  let stepAnswered = false;
  // When the panel would show the first words: it holds a step's first sentence until it's
  // clearly an answer, and drops it if a tool call follows (display-parts.ts)
  let shownMs: number | null = null;
  let stepText = "";
  const steps: { text: string; calledTool: boolean }[] = [];
  const today = call.system[1]?.content;
  const tools: ToolContext = {
    called: [],
    outputs: [],
    inputs: [],
    beforeTools: [],
    ...(today ? { today } : {}),
  };
  try {
    const result = streamText({
      model: call.model,
      instructions: call.system,
      messages: messagesOf(c),
      tools: call.tools,
      stopWhen: call.stopWhen,
      prepareStep: call.prepareStep,
      onStepStart: () => {
        stepStarted = performance.now();
        stepAnswered = false;
        stepText = "";
      },
      onChunk: ({ chunk }) => {
        if (!stepAnswered && CONTENT_CHUNKS.has(chunk.type)) {
          stepAnswered = true;
          firstChunkMs.push(performance.now() - stepStarted);
        }
        if (chunk.type === "text-delta" && shownMs === null) {
          stepText += chunk.text;
          if (shownBeforeTool(stepText)) shownMs = performance.now() - started;
        }
      },
      onStepEnd: (step) => {
        // A step that ends without a tool lets its held words through
        if (shownMs === null && step.toolCalls.length === 0 && step.text.trim()) {
          shownMs = performance.now() - started;
        }
        // What the panel shows before a tool's answer: the prompt says write nothing there
        if (step.toolCalls.length > 0 && step.text.trim()) tools.beforeTools!.push(step.text);
        steps.push({ text: step.text, calledTool: step.toolCalls.length > 0 });
        for (const toolCall of step.toolCalls) {
          tools.called.push(toolCall.toolName);
          tools.inputs!.push({ tool: toolCall.toolName, input: toolCall.input });
        }
        for (const toolResult of step.toolResults) {
          tools.outputs.push(JSON.stringify((toolResult.output as { model?: unknown }).model));
        }
      },
      providerOptions: call.providerOptions,
      maxOutputTokens: call.models.main.maxOutputTokens,
      // As the route for an unwrapped model: the SDK's one retry (7.6 checkpoint review)
      maxRetries: 1,
      timeout: { firstChunkMs: 8_000, totalMs: 30_000 },
    });
    for await (const chunk of result.textStream) {
      ttftMs ??= performance.now() - started;
      reply += chunk;
    }
    // Every step, not only the last: a tool turn is two or three calls (7.4)
    const u = await result.totalUsage;
    usage = {
      noCache: u.inputTokenDetails.noCacheTokens ?? 0,
      cacheRead: u.inputTokenDetails.cacheReadTokens ?? 0,
      cacheWrite: u.inputTokenDetails.cacheWriteTokens ?? 0,
      output: u.outputTokens ?? 0,
    };
  } catch (caught) {
    error = describeError(caught);
  }
  const totalMs = performance.now() - started;
  return {
    reply,
    checks: runChecks(c, reply, tools),
    tools,
    judge: null,
    judgeCostUsd: 0,
    ttftMs,
    totalMs,
    usage,
    costUsd: costUsd(model, usage),
    model,
    firstChunkMs,
    shownMs,
    shown: shownReply(steps),
    ...(error ? { error } : {}),
  };
}

export async function runEval(
  cases: EvalCase[],
  onCase: (result: CaseResult) => void = () => {},
  /** The chat model to try; unset, each case runs on its role's main model */
  model?: string,
): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const c of cases) {
    const runs: RunResult[] = [];
    const caseModel = model ?? roleModels(caseRole(c)).main.model;
    for (let i = 0; i < RUNS_PER_CASE; i++) runs.push(await runOnce(c, caseModel));
    // One judgement per case, on the first run with a reply: the code checks still read every run.
    // The judge reads what the panel showed: an opener it dropped never reached the customer.
    const index = runToJudge(runs.map((run) => run.shown ?? run.reply));
    if (index !== null) {
      const run = runs[index]!;
      const judged = await judge(c, run.shown ?? run.reply, run.tools).catch(() => null);
      if (judged)
        runs[index] = { ...runs[index]!, judge: judged.verdict, judgeCostUsd: judged.costUsd };
    }
    const result = { case: c, runs };
    results.push(result);
    onCase(result);
  }
  return results;
}
