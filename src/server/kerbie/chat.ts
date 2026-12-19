import { waitUntil } from "@vercel/functions";
import { APICallError, convertToModelMessages, streamText } from "ai";
import type { LanguageModel, LanguageModelUsage, UIMessage, UIMessageChunk } from "ai";

import type { Actor } from "#/server/auth/actor";
import { RateLimitError } from "#/server/auth/errors";
import { globalSpendToday, reserveTurn, settleTurn, type TopicWrite } from "#/server/data/ai-spend";
import { KERBIE_SETTINGS_CACHE_MS, getKerbieSettings } from "#/server/data/kerbie-settings";
import { KERBIE_BURST_RULE } from "#/server/data/rate-limit-rules";
import { limit, rateLimitSubject } from "#/server/db/rate-limit";
import { clientIp, getTurnstileVerifier } from "#/server/security/turnstile";

import { buildKerbieCall } from "./call";
import {
  KERBIE_LIMITS,
  KERBIE_STEP_CAP,
  PREFIX_TOKENS_MAX,
  TOOL_RESULT_TOKENS_MAX,
  TOPIC_RESERVE_MICROS,
} from "./config";
import { turnReserveMicros } from "./cost";
import { displayParts } from "./display-parts";
import { isFallbackModel } from "./fallback-model";
import { MAX_BODY_BYTES, parseChatRequest } from "./request";
import { PASS_COOKIE, issuePass, passCookie, signReply, verifyPass } from "./signing";
import type { KerbieSources } from "./tools/sources";
import { labelTopic, topicContext } from "./topics";
import { stepModelsOf, topicUsage, turnUsage } from "./usage";
import type { TurnEnd } from "./usage";

// POST /api/kerbie/chat and GET /api/kerbie/status (7.2, decisions 6 to 13; 7.3, decision 10). The
// checks run in this order, cheapest first, and nothing reaches the model unless every one passes:
//   validate → kill switch → session → burst rule → Turnstile → reserve → model → stream → settle
// The only database writes before the first word are the session, the rate limit and the spend
// reservation; the turn's usage is written once, after the stream (defer). Logs never hold message
// text: only the error's class, status and the provider's request id.

export type KerbieError =
  | "bad_request"
  | "bot_check"
  | "slow_down"
  | "daily_limit"
  | "unavailable"
  | "failed";

const STATUS: Record<KerbieError, number> = {
  bad_request: 400,
  bot_check: 403,
  slow_down: 429,
  daily_limit: 429,
  unavailable: 503,
  failed: 502,
};

const NO_STORE = { "Cache-Control": "private, no-store" };

function refuse(
  error: KerbieError,
  extra: Record<string, string> = {},
  setCookie: string | null = null,
): Response {
  return Response.json(
    { error, ...extra },
    {
      status: STATUS[error],
      headers: { ...NO_STORE, ...(setCookie ? { "Set-Cookie": setCookie } : {}) },
    },
  );
}

export interface ChatDeps {
  model?: LanguageModel;
  now?: () => number;
  getActor?: (headers: Headers) => Promise<Actor | null>;
  /** Keeps the usage settle alive after the response (Vercel's waitUntil); tests collect it */
  defer?: (work: Promise<unknown>) => void;
  /** Tests only: a settle that fails */
  settle?: typeof settleTurn;
  /** Tests only: the tools' sources instead of the database */
  sources?: KerbieSources;
  /** Tests only: the topic labeller (7.4b) */
  labelTopic?: typeof labelTopic;
}

function actorKind(actor: Actor | null): "guest" | "customer" | "staff" {
  if (!actor) return "guest";
  return actor.staff ? "staff" : "customer";
}

/** The UTF-8 size of the messages' text: a ceiling on their tokens, for the worst case (decision 8) */
function textBytes(messages: UIMessage[]): number {
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "text") bytes += encoder.encode(part.text).byteLength;
    }
  }
  return bytes;
}

/** Adds up the finished steps' usage, for an abort (the SDK gives steps, not a total) */
function sumSteps(steps: readonly { usage: LanguageModelUsage }[]): LanguageModelUsage | null {
  if (steps.length === 0) return null;
  const add = (a: number | undefined, b: number | undefined) =>
    a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
  return steps
    .map((step) => step.usage)
    .reduce((a, b) => ({
      ...a,
      inputTokens: add(a.inputTokens, b.inputTokens),
      inputTokenDetails: {
        noCacheTokens: add(a.inputTokenDetails.noCacheTokens, b.inputTokenDetails.noCacheTokens),
        cacheReadTokens: add(
          a.inputTokenDetails.cacheReadTokens,
          b.inputTokenDetails.cacheReadTokens,
        ),
        cacheWriteTokens: add(
          a.inputTokenDetails.cacheWriteTokens,
          b.inputTokenDetails.cacheWriteTokens,
        ),
      },
      outputTokens: add(a.outputTokens, b.outputTokens),
    }));
}

async function defaultGetActor(headers: Headers): Promise<Actor | null> {
  const { getActor } = await import("#/server/auth/actor");
  return getActor(headers);
}

function readPass(headers: Headers): string | undefined {
  return (headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${PASS_COOKIE}=`))
    ?.slice(PASS_COOKIE.length + 1);
}

async function readBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return undefined;
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function logFailure(error: unknown): void {
  if (APICallError.isInstance(error)) {
    console.error("[kerbie] model call failed", {
      name: error.name,
      status: error.statusCode ?? null,
      requestId: error.responseHeaders?.["request-id"] ?? null,
    });
  } else {
    console.error("[kerbie] model call failed", {
      name: error instanceof Error ? error.name : typeof error,
    });
  }
}

/**
 * Signs the reply once its text is complete: a `message-metadata` chunk with `{ sig, at }` goes out
 * just before `finish`. (The SDK's own messageMetadata callback is synchronous; signing isn't.)
 * Only a whole reply is signed: one that errored, hit the length limit or was filtered has no
 * signature, so the panel leaves it out of what it sends next (decision 8).
 */
function signOnFinish(at: number): TransformStream<UIMessageChunk, UIMessageChunk> {
  let text = "";
  let failed = false;
  return new TransformStream({
    async transform(chunk, controller) {
      if (chunk.type === "text-delta") text += chunk.delta;
      if (chunk.type === "error") failed = true;
      if (chunk.type === "finish" && !failed && chunk.finishReason === "stop" && text) {
        controller.enqueue({
          type: "message-metadata",
          messageMetadata: { sig: await signReply(text, at), at },
        });
      }
      controller.enqueue(chunk);
    },
  });
}

/**
 * Holds the response until the first words (or an error) arrive, so a call that fails before
 * answering is a plain 502 the panel can offer Retry on, not a stream that ends in an error.
 */
async function firstWordsOrError(
  stream: ReadableStream<UIMessageChunk>,
  hooks: { onDone: () => void; onCancel: () => void } = { onDone() {}, onCancel() {} },
): Promise<{ ok: true; stream: ReadableStream<UIMessageChunk> } | { ok: false }> {
  const reader = stream.getReader();
  const held: UIMessageChunk[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    // Ended or finished without a word (an empty reply) counts as a failure too
    if (done || value.type === "error" || value.type === "finish") {
      reader.cancel().catch(() => {});
      return { ok: false };
    }
    held.push(value);
    if (value.type === "text-delta") break;
  }
  return {
    ok: true,
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const chunk of held) controller.enqueue(chunk);
      },
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          hooks.onDone();
        } else controller.enqueue(value);
      },
      // A closed connection: nothing pulls again, so the SDK's onAbort never fires (7.3)
      cancel(reason) {
        hooks.onCancel();
        return reader.cancel(reason);
      },
    }),
  };
}

function toSse(stream: ReadableStream<UIMessageChunk>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, Uint8Array>({
      transform(chunk, controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      },
      flush(controller) {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      },
    }),
  );
}

export async function handleChat(request: Request, deps: ChatDeps = {}): Promise<Response> {
  const now = (deps.now ?? Date.now)();

  // 1. Validate
  const parsed = await parseChatRequest(await readBody(request), now);
  if (!parsed.ok) return refuse("bad_request", { field: parsed.field });

  // 2. Kill switch (and the global cap, read with it)
  const settings = await getKerbieSettings(now);
  if (!settings.enabled) return refuse("unavailable");

  // Steps 3 to 6: anything unexpected (the session store, the rate-limit table, a missing API key)
  // is a JSON 502 the panel can offer Retry on. A pass already earned rides along, because the
  // Turnstile token was single-use and is spent.
  let setCookie: string | null = null;
  const failed = () => refuse("failed", {}, setCookie);
  let first: Awaited<ReturnType<typeof firstWordsOrError>>;
  // Once a turn is reserved, a failure before the model's callbacks still settles it
  let settleOnFailure: () => void = () => {};
  try {
    // 3. Session
    const actor = await (deps.getActor ?? defaultGetActor)(request.headers);

    // 4. Rate limit, every message (the daily quota is counted at the reservation, step 6)
    const subject = await rateLimitSubject(actor, request.headers);
    try {
      await limit(`kerbie.burst:${subject}`, KERBIE_BURST_RULE);
    } catch (error) {
      if (!(error instanceof RateLimitError)) throw error;
      return refuse("slow_down");
    }

    // 5. Turnstile, for guests without a valid pass
    if (!actor && !(await verifyPass(readPass(request.headers), now))) {
      const token = parsed.turnstileToken;
      if (!token || !(await getTurnstileVerifier()(token, clientIp(request.headers)))) {
        return refuse("bot_check");
      }
      setCookie = passCookie(await issuePass(now));
    }

    // 6. Reserve the worst case against the subject's quota and cap and the global cap (7.3):
    // every step of the 3, with the role's prefix and the tool results so far (7.4, decision 7)
    const call = buildKerbieCall(actor, { sources: deps.sources, headers: request.headers });
    const reservation = await reserveTurn({
      subject,
      // The turn's worst case, and its topic label's (7.4b, decision 7)
      amountMicros:
        turnReserveMicros(
          // The dearer of the role's main and fallback models (7.6, decision 6)
          call.models,
          KERBIE_STEP_CAP,
          textBytes(parsed.messages),
          PREFIX_TOKENS_MAX[call.role],
          TOOL_RESULT_TOKENS_MAX,
        ) + TOPIC_RESERVE_MICROS,
      personalCapMicros: KERBIE_LIMITS.personalCapMicros,
      globalCapMicros: settings.dailyCapMicros,
      messagesPerDay: KERBIE_LIMITS.messagesPerDay,
    });
    if (!reservation.ok) return refuse(reservation.refusal, {}, setCookie);

    // Settles once, whichever of finish, abort or error comes first (decision 9)
    const started = performance.now();
    let ttftMs: number | null = null;
    const toolsRan: string[] = [];
    let settledOnce = false;
    const settle = (end: TurnEnd) => {
      if (settledOnce) return;
      settledOnce = true;
      const usage = turnUsage(end, {
        mainModel: call.models.main.model,
        reservedMicros: reservation.reservedMicros,
        userId: actor?.userId ?? null,
        actor: actorKind(actor),
        page: parsed.page,
        ttftMs,
        latencyMs: Math.round(performance.now() - started),
        tools: toolsRan,
      });
      // A finished turn's question is labelled after the reply, inside the same deferred work,
      // and the label settles with the turn (7.4b, decisions 4 and 7). The text stays in memory
      let context: string | null = null;
      try {
        context =
          usage.outcome === "ok" || usage.outcome === "length"
            ? topicContext(
                parsed.messages.map((m) => ({
                  role: m.role as "user" | "assistant",
                  text: m.parts.map((p) => (p.type === "text" ? p.text : "")).join(""),
                })),
              )
            : null;
      } catch {
        // A label is never worth a turn that doesn't settle
        context = null;
      }
      const labelled = async (): Promise<TopicWrite | undefined> => {
        if (!context) return undefined;
        const begun = performance.now();
        const label = await (deps.labelTopic ?? labelTopic)(context);
        return {
          usage: topicUsage(label, usage, Math.round(performance.now() - begun)),
          row: {
            actor: actor ? "customer" : "guest",
            topic: label.topic,
            answered: !usage.dontKnow,
            handedOff: usage.handoff,
            page: usage.page,
          },
        };
      };
      // Labelling can't block the settle: a label that throws is no label, and a settle the label
      // breaks is tried again without it, so the turn's row and its reservation's release land
      const at = { subject, day: reservation.day };
      const settleWith = deps.settle ?? settleTurn;
      (deps.defer ?? waitUntil)(
        (async () => {
          const topic = await labelled().catch(() => undefined);
          try {
            await settleWith(at, usage, topic);
          } catch (error) {
            if (!topic) throw error;
            console.error("[kerbie] topic settle failed", {
              name: error instanceof Error ? error.name : typeof error,
            });
            await settleWith(at, usage);
          }
        })().catch((error: unknown) => {
          console.error("[kerbie] settle failed", {
            name: error instanceof Error ? error.name : typeof error,
          });
        }),
      );
    };
    const failedEnd = (aborted: boolean): TurnEnd => ({
      usage: null,
      steps: 0,
      finishReason: null,
      aborted,
      errored: !aborted,
      text: "",
    });
    // An error only marks the turn: the SDK still ends the step and reports the real usage
    let errored = false;
    // No word came back (the 502 path). A provider error is billed nothing, so it costs the caps
    // nothing either, or an outage would spend everyone's quota on Retry (final review). Anything
    // else, such as an empty reply, keeps the worst case: it may have used tokens.
    const nothingBilled: TurnEnd = {
      usage: {
        inputTokens: 0,
        inputTokenDetails: { noCacheTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        outputTokens: 0,
        outputTokenDetails: { textTokens: 0, reasoningTokens: 0 },
        totalTokens: 0,
      },
      steps: 0,
      finishReason: null,
      aborted: false,
      errored: true,
      text: "",
    };
    // Steps that finished: a later step's error still bills the earlier ones (7.4 checkpoint
    // review: a tool step, then a provider error, used to settle as nothing billed)
    const finishedSteps: { response: { modelId: string }; usage: LanguageModelUsage }[] = [];
    settleOnFailure = () => {
      if (finishedSteps.length > 0) {
        settle({
          ...failedEnd(false),
          usage: sumSteps(finishedSteps),
          steps: finishedSteps.length,
          stepModels: stepModelsOf(finishedSteps),
        });
      } else settle(errored ? nothingBilled : failedEnd(false));
    };

    // 7. The model, up to 3 steps, the last one text only (7.4, decision 7)
    const model = deps.model ?? call.model;
    const result = streamText({
      model,
      instructions: call.system,
      messages: await convertToModelMessages(parsed.messages),
      tools: call.tools,
      stopWhen: call.stopWhen,
      prepareStep: call.prepareStep,
      providerOptions: call.providerOptions,
      maxOutputTokens: call.models.main.maxOutputTokens,
      // With a fallback, its main-then-fallback is the one retry (7.6, decision 7); without one,
      // the SDK's single retry stays (checkpoint review)
      maxRetries: isFallbackModel(model) ? 0 : 1,
      timeout: { firstChunkMs: 8_000, totalMs: 30_000 },
      abortSignal: request.signal,
      onChunk: ({ chunk }) => {
        if (chunk.type === "text-delta" && ttftMs === null) {
          ttftMs = Math.round(performance.now() - started);
        }
      },
      onStepEnd: (step) => {
        finishedSteps.push(step);
        // Named from the steps too: the panel's stream may be read after onFinish (review)
        for (const toolCall of step.toolCalls) toolsRan.push(toolCall.toolName);
      },
      onFinish: (event) =>
        settle({
          usage: event.totalUsage,
          steps: event.steps.length,
          finishReason: event.finishReason,
          aborted: false,
          errored,
          text: event.text,
          stepModels: stepModelsOf(event.steps),
        }),
      onAbort: (event) =>
        settle({
          ...failedEnd(true),
          usage: sumSteps(event.steps),
          steps: event.steps.length,
          stepModels: stepModelsOf(event.steps),
        }),
      onError: ({ error }) => {
        logFailure(error);
        errored = true;
      },
    });

    first = await firstWordsOrError(
      result
        .toUIMessageStream({ sendReasoning: false, onError: () => "Something went wrong." })
        // Tool chunks out, the panel's display parts in (7.4, decision 9)
        .pipeThrough(displayParts((name) => toolsRan.push(name)))
        .pipeThrough(signOnFinish(now)),
      {
        // Fallbacks once onFinish or onAbort had their chance: the once-flag keeps the first
        onDone: () => settle(failedEnd(false)),
        onCancel: () => settle(failedEnd(true)),
      },
    );
  } catch (error) {
    logFailure(error);
    settleOnFailure();
    return failed();
  }
  if (!first.ok) {
    settleOnFailure();
    return failed();
  }

  return new Response(toSse(first.stream), {
    headers: {
      ...NO_STORE,
      "Content-Type": "text/event-stream",
      "X-Accel-Buffering": "no",
      "x-vercel-ai-ui-message-stream": "v1",
      ...(setCookie ? { "Set-Cookie": setCookie } : {}),
    },
  });
}

// Today's global spend for `status` (7.3, decision 11), cached like the settings. A failed read
// isn't cached and reads as room left: the chat route's reservation is the real guard.
let spendCache: { reachedCap: boolean; readAt: number } | null = null;

async function capReached(now: number, capMicros: number): Promise<boolean> {
  if (spendCache && now - spendCache.readAt < KERBIE_SETTINGS_CACHE_MS) {
    return spendCache.reachedCap;
  }
  try {
    const today = await globalSpendToday();
    const reachedCap = today.spentMicros + today.reservedMicros >= capMicros;
    spendCache = { reachedCap, readAt: now };
    return reachedCap;
  } catch {
    spendCache = null;
    return false;
  }
}

export function resetKerbieStatusCacheForTests(): void {
  spendCache = null;
}

export async function handleStatus(now: number = Date.now()): Promise<Response> {
  const settings = await getKerbieSettings(now);
  const available = settings.enabled && !(await capReached(now, settings.dailyCapMicros));
  return Response.json({ available }, { headers: NO_STORE });
}
