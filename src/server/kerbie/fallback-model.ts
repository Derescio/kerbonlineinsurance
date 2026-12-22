import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
} from "@ai-sdk/provider";
import { APICallError } from "ai";

import type { ChatSettings } from "./config";

// The same-provider fallback (7.6, decisions 5 and 7). The route and tools see one model: when the
// main model's call fails before its first content chunk, on an error worth retrying, the same call
// goes to the fallback model. After the first content chunk nothing is retried: the customer has
// seen words. Every stream is stamped with the id of the model that answered, so each step is
// costed and recorded at that model (decisions 6 and 8). Stateless: each step decides on its own.

export interface FallbackInfo {
  from: string;
  to: string;
  name: string;
  status: number | null;
}

export interface FallbackModelOptions {
  main: LanguageModelV4;
  mainId: string;
  fallback: LanguageModelV4;
  fallbackId: string;
  fallbackThinking: ChatSettings["thinking"];
  /** The main model's own first-content-chunk limit; null = errors only */
  firstChunkMs: number | null;
  /** Defaults to console.error("[kerbie] fell back", info): never message text */
  log?: (info: FallbackInfo) => void;
}

const BRAND = Symbol("kerbie-fallback-model");

/** Anthropic's in-stream error types worth another model's try */
const RETRYABLE_TYPES = new Set([
  "overloaded_error",
  "api_error",
  "rate_limit_error",
  "timeout_error",
]);

/**
 * Parts that aren't the reply: anything else is the first content chunk. A block's start and end
 * carry no words, so a main model that stalls after one still falls back (final review).
 */
const NOT_CONTENT = new Set([
  "stream-start",
  "response-metadata",
  "raw",
  "error",
  "finish",
  "text-start",
  "text-end",
  "reasoning-start",
  "reasoning-end",
]);

class FirstChunkTimeout extends Error {
  override name = "FirstChunkTimeout";
}

function errorType(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const value = error as { type?: unknown; error?: { type?: unknown } };
  const type = value.type ?? value.error?.type;
  return typeof type === "string" ? type : undefined;
}

/** 408, 429, 5xx (529 included), network errors and our own timeout; never another 4xx or an abort */
export function isRetryable(error: unknown): boolean {
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (status === undefined) return error.isRetryable;
    return status === 408 || status === 429 || status >= 500;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError") return false;
    if (error instanceof FirstChunkTimeout) return true;
    return (
      error instanceof TypeError ||
      /network|fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(error.message)
    );
  }
  const type = errorType(error);
  return type !== undefined && RETRYABLE_TYPES.has(type);
}

export function isFallbackModel(model: unknown): boolean {
  return typeof model === "object" && model !== null && BRAND in model;
}

function describe(error: unknown): { name: string; status: number | null } {
  if (APICallError.isInstance(error)) return { name: error.name, status: error.statusCode ?? null };
  if (error instanceof Error) return { name: error.name, status: null };
  return { name: errorType(error) ?? typeof error, status: null };
}

/**
 * Replays what was read, then the rest, with every response-metadata naming `modelId`. `done` runs
 * once when the stream ends, fails or is cancelled (with the cancel's reason): the main call's
 * abort relay lives until then (checkpoint review).
 */
function stamped(
  held: LanguageModelV4StreamPart[],
  reader: ReadableStreamDefaultReader<LanguageModelV4StreamPart> | null,
  modelId: string,
  done: (cancelled?: unknown) => void = () => {},
): ReadableStream<LanguageModelV4StreamPart> {
  let finished = false;
  const finish = (cancelled?: unknown) => {
    if (finished) return;
    finished = true;
    done(cancelled);
  };
  const stamp = (part: LanguageModelV4StreamPart): LanguageModelV4StreamPart =>
    part.type === "response-metadata" ? { ...part, modelId } : part;
  const first: LanguageModelV4StreamPart[] =
    held[0]?.type === "stream-start"
      ? [held[0], { type: "response-metadata", modelId }, ...held.slice(1).map(stamp)]
      : [{ type: "response-metadata", modelId }, ...held.map(stamp)];
  return new ReadableStream<LanguageModelV4StreamPart>({
    start(controller) {
      for (const part of first) controller.enqueue(part);
      if (!reader) {
        controller.close();
        finish();
      }
    },
    async pull(controller) {
      if (!reader) return;
      try {
        const next = await reader.read();
        if (next.done) {
          controller.close();
          finish();
        } else controller.enqueue(stamp(next.value));
      } catch (error) {
        finish();
        throw error;
      }
    },
    cancel(reason) {
      finish(reason ?? new Error("cancelled"));
      return reader?.cancel(reason);
    },
  });
}

/** From a stream that starts with what was held, so the stamp goes after its stream-start */
function stampedStream(
  stream: ReadableStream<LanguageModelV4StreamPart>,
  modelId: string,
): Promise<ReadableStream<LanguageModelV4StreamPart>> {
  const reader = stream.getReader();
  return reader
    .read()
    .then(({ done, value }) => stamped(done ? [] : [value], done ? null : reader, modelId));
}

type Attempt =
  | {
      kind: "read";
      result: LanguageModelV4StreamResult;
      held: LanguageModelV4StreamPart[];
      reader: ReadableStreamDefaultReader<LanguageModelV4StreamPart>;
      ended: boolean;
    }
  | {
      kind: "error";
      error: unknown;
      result: LanguageModelV4StreamResult;
      held: LanguageModelV4StreamPart[];
      reader: ReadableStreamDefaultReader<LanguageModelV4StreamPart>;
    };

/** Reads the main stream up to its first content chunk, an error, a finish, or its end */
async function untilFirstContent(result: LanguageModelV4StreamResult): Promise<Attempt> {
  const reader = result.stream.getReader();
  const held: LanguageModelV4StreamPart[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { kind: "read", result, held, reader, ended: true };
    if (value.type === "error") return { kind: "error", error: value.error, result, held, reader };
    held.push(value);
    if (!NOT_CONTENT.has(value.type) || value.type === "finish") {
      return { kind: "read", result, held, reader, ended: false };
    }
  }
}

export function createFallbackModel(options: FallbackModelOptions): LanguageModelV4 {
  const { main, mainId, fallback, fallbackId, fallbackThinking, firstChunkMs } = options;
  const log = options.log ?? ((info: FallbackInfo) => console.error("[kerbie] fell back", info));

  const forFallback = (call: LanguageModelV4CallOptions): LanguageModelV4CallOptions => {
    const anthropic = (call.providerOptions?.anthropic ?? {}) as Record<string, unknown>;
    return {
      ...call,
      providerOptions: {
        ...call.providerOptions,
        anthropic: { ...anthropic, thinking: { type: fallbackThinking } } as never,
      },
    };
  };

  const fellBack = (error: unknown) => log({ from: mainId, to: fallbackId, ...describe(error) });

  return {
    [BRAND]: true,
    specificationVersion: "v4",
    provider: main.provider,
    modelId: mainId,
    supportedUrls: main.supportedUrls,

    async doGenerate(call) {
      try {
        const result = await main.doGenerate(call);
        return { ...result, response: { ...result.response, modelId: mainId } };
      } catch (error) {
        if (!isRetryable(error) || call.abortSignal?.aborted) throw error;
        fellBack(error);
        const result = await fallback.doGenerate(forFallback(call));
        return { ...result, response: { ...result.response, modelId: fallbackId } };
      }
    },

    async doStream(call) {
      // The main call gets its own signal: our timeout aborts it, and so does the request's
      const own = new AbortController();
      const onAbort = () => own.abort(call.abortSignal?.reason);
      if (call.abortSignal?.aborted) own.abort(call.abortSignal.reason);
      call.abortSignal?.addEventListener("abort", onAbort, { once: true });

      let timer: ReturnType<typeof setTimeout> | undefined;
      const attempt = Promise.resolve(main.doStream({ ...call, abortSignal: own.signal })).then(
        untilFirstContent,
      );
      let outcome: Attempt | { kind: "threw"; error: unknown };
      try {
        const timeout =
          firstChunkMs === null
            ? null
            : new Promise<"timeout">((resolve) => {
                timer = setTimeout(() => resolve("timeout"), firstChunkMs);
              });
        const raced = await (timeout ? Promise.race([attempt, timeout]) : attempt);
        if (raced === "timeout") {
          own.abort(new FirstChunkTimeout());
          // The main call's own end, whatever it is, is no longer anyone's
          attempt.then((late) => late.reader.cancel().catch(() => {})).catch(() => {});
          outcome = {
            kind: "threw",
            error: new FirstChunkTimeout(`no first chunk in ${firstChunkMs} ms`),
          };
        } else outcome = raced;
      } catch (error) {
        outcome = { kind: "threw", error };
      } finally {
        clearTimeout(timer);
      }
      // Until the main call's stream ends, the request's abort still reaches it (review)
      const release = (cancelled?: unknown) => {
        call.abortSignal?.removeEventListener("abort", onAbort);
        if (cancelled !== undefined) own.abort(cancelled);
      };

      if (outcome.kind === "read") {
        return {
          ...outcome.result,
          stream: stamped(outcome.held, outcome.ended ? null : outcome.reader, mainId, release),
        };
      }
      const retry = isRetryable(outcome.error) && !call.abortSignal?.aborted;
      if (!retry) {
        if (outcome.kind === "threw") {
          release();
          throw outcome.error;
        }
        // An error part not worth retrying passes through, as it would unwrapped
        const { held, reader, error, result } = outcome;
        return {
          ...result,
          stream: stamped([...held, { type: "error", error }], reader, mainId, release),
        };
      }
      release();
      if (outcome.kind === "error") outcome.reader.cancel().catch(() => {});
      own.abort();
      fellBack(outcome.error);
      const result = await fallback.doStream(forFallback(call));
      return { ...result, stream: await stampedStream(result.stream, fallbackId) };
    },
  } as LanguageModelV4;
}
