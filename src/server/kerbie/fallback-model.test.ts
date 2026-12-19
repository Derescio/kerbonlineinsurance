import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createFallbackModel,
  isFallbackModel,
  isRetryable,
  type FallbackInfo,
} from "./fallback-model";

// The same-provider fallback (7.6, decision 5): the fallback model answers only when the main one
// fails before its first content chunk, on an error worth retrying.

const MAIN = "claude-sonnet-5-5";
const FALLBACK = "claude-haiku-5-5";

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

const apiError = (statusCode: number) =>
  new APICallError({
    message: `status ${statusCode}`,
    url: "x",
    requestBodyValues: {},
    statusCode,
  });

function streamOf(parts: LanguageModelV4StreamPart[], holdMs = 0) {
  return new ReadableStream<LanguageModelV4StreamPart>({
    async start(controller) {
      for (const part of parts) controller.enqueue(part);
      if (holdMs) await new Promise((resolve) => setTimeout(resolve, holdMs));
      controller.close();
    },
  });
}

const answer = (text: string, modelId?: string): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  ...(modelId ? [{ type: "response-metadata" as const, modelId }] : []),
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
];

const answering = (text: string, modelId?: string) =>
  new MockLanguageModelV4({
    modelId: "mock",
    doStream: async () => ({ stream: streamOf(answer(text, modelId)) }),
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "end_turn" },
      usage: USAGE,
      warnings: [],
    }),
  });

const rejecting = (error: unknown) =>
  new MockLanguageModelV4({
    doStream: async () => {
      throw error;
    },
    doGenerate: async () => {
      throw error;
    },
  });

function wrap(
  main: MockLanguageModelV4,
  fallback: MockLanguageModelV4,
  extra: { firstChunkMs?: number | null } = {},
) {
  const log = vi.fn<(info: FallbackInfo) => void>();
  const model = createFallbackModel({
    main,
    mainId: MAIN,
    fallback,
    fallbackId: FALLBACK,
    fallbackThinking: "disabled",
    firstChunkMs: extra.firstChunkMs ?? null,
    log,
  });
  return { model, log };
}

const OPTIONS: LanguageModelV4CallOptions = {
  prompt: [{ role: "user", content: [{ type: "text", text: "Hi" }] }],
  providerOptions: { anthropic: { thinking: { type: "between_tools" }, effort: "low" } },
};

async function read(stream: ReadableStream<LanguageModelV4StreamPart>) {
  const parts: LanguageModelV4StreamPart[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return parts;
    parts.push(value);
  }
}

const textOf = (parts: LanguageModelV4StreamPart[]) =>
  parts.map((p) => (p.type === "text-delta" ? p.delta : "")).join("");

const modelIds = (parts: LanguageModelV4StreamPart[]) =>
  parts.flatMap((p) => (p.type === "response-metadata" ? [p.modelId] : []));

describe("isRetryable", () => {
  it.each([408, 429, 500, 503, 529])("retries an API error %i", (status) => {
    expect(isRetryable(apiError(status))).toBe(true);
  });

  it.each([400, 401, 404])("doesn't retry an API error %i", (status) => {
    expect(isRetryable(apiError(status))).toBe(false);
  });

  it("retries a network error", () => {
    expect(isRetryable(new TypeError("fetch failed"))).toBe(true);
  });

  it("retries Anthropic's in-stream error objects", () => {
    expect(isRetryable({ type: "overloaded_error" })).toBe(true);
    expect(isRetryable({ type: "api_error" })).toBe(true);
    expect(isRetryable({ type: "rate_limit_error" })).toBe(true);
    expect(isRetryable({ error: { type: "overloaded_error" } })).toBe(true);
    expect(isRetryable({ type: "invalid_request_error" })).toBe(false);
  });

  it("doesn't retry an abort", () => {
    const abort = new Error("aborted");
    abort.name = "AbortError";
    expect(isRetryable(abort)).toBe(false);
  });
});

describe("createFallbackModel", () => {
  it("is branded, and keeps the main model's id", () => {
    const { model } = wrap(answering("a"), answering("b"));
    expect(isFallbackModel(model)).toBe(true);
    expect(isFallbackModel(answering("a"))).toBe(false);
    expect(model.modelId).toBe(MAIN);
  });

  it("falls back when the main call throws a 529", async () => {
    const { model, log } = wrap(rejecting(apiError(529)), answering("From the fallback"));
    const { stream } = await model.doStream(OPTIONS);
    const parts = await read(stream);
    expect(textOf(parts)).toBe("From the fallback");
    expect(modelIds(parts)).toEqual([FALLBACK]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toMatchObject({ from: MAIN, to: FALLBACK, status: 529 });
  });

  it("falls back on an overloaded error part before any content", async () => {
    const main = new MockLanguageModelV4({
      doStream: async () => ({
        stream: streamOf([
          { type: "stream-start", warnings: [] },
          { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
        ]),
      }),
    });
    const { model } = wrap(main, answering("From the fallback"));
    const parts = await read((await model.doStream(OPTIONS)).stream);
    expect(textOf(parts)).toBe("From the fallback");
    expect(parts.some((p) => p.type === "error")).toBe(false);
  });

  it("swaps in the fallback's thinking setting", async () => {
    const main = rejecting(apiError(503));
    const fallback = answering("ok");
    const { model } = wrap(main, fallback);
    await read((await model.doStream(OPTIONS)).stream);
    expect(fallback.doStreamCalls[0]!.providerOptions).toEqual({
      anthropic: { thinking: { type: "disabled" }, effort: "low" },
    });
    expect(main.doStreamCalls[0]!.providerOptions).toEqual(OPTIONS.providerOptions);
  });

  it("never falls back after the first content chunk", async () => {
    const main = new MockLanguageModelV4({
      doStream: async () => ({
        stream: streamOf([
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: "Hi" },
          { type: "error", error: apiError(503) },
        ]),
      }),
    });
    const fallback = answering("never");
    const { model } = wrap(main, fallback);
    const parts = await read((await model.doStream(OPTIONS)).stream);
    expect(textOf(parts)).toBe("Hi");
    expect(parts.some((p) => p.type === "error")).toBe(true);
    expect(fallback.doStreamCalls).toHaveLength(0);
  });

  it("passes a 400 through", async () => {
    const fallback = answering("never");
    const { model } = wrap(rejecting(apiError(400)), fallback);
    await expect(model.doStream(OPTIONS)).rejects.toMatchObject({ statusCode: 400 });
    expect(fallback.doStreamCalls).toHaveLength(0);
  });

  it("falls back when the main is silent past firstChunkMs, and aborts the main call", async () => {
    const main = new MockLanguageModelV4({
      doStream: async () => ({
        stream: streamOf([{ type: "stream-start", warnings: [] }], 500),
      }),
    });
    const { model, log } = wrap(main, answering("From the fallback"), { firstChunkMs: 50 });
    const parts = await read((await model.doStream(OPTIONS)).stream);
    expect(textOf(parts)).toBe("From the fallback");
    expect(main.doStreamCalls[0]!.abortSignal?.aborted).toBe(true);
    expect(log.mock.calls[0]![0]).toMatchObject({ name: "FirstChunkTimeout", status: null });
  });

  // Final review: a text-start carries no words, so a main that stalls after it still falls back
  it("falls back when the main stalls after text-start, before any words", async () => {
    const main = new MockLanguageModelV4({
      doStream: async () => ({
        stream: streamOf(
          [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
          ],
          500,
        ),
      }),
    });
    const { model } = wrap(main, answering("From the fallback"), { firstChunkMs: 50 });
    const parts = await read((await model.doStream(OPTIONS)).stream);
    expect(textOf(parts)).toBe("From the fallback");
    expect(main.doStreamCalls[0]!.abortSignal?.aborted).toBe(true);
  });

  it("doesn't fall back when the request itself is aborted", async () => {
    const request = new AbortController();
    const main = new MockLanguageModelV4({
      doStream: async ({ abortSignal }) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const error = new Error("aborted");
        error.name = "AbortError";
        if (abortSignal?.aborted) throw error;
        return { stream: streamOf(answer("late")) };
      },
    });
    const fallback = answering("never");
    const { model } = wrap(main, fallback, { firstChunkMs: 1_000 });
    const pending = model.doStream({ ...OPTIONS, abortSignal: request.signal });
    request.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fallback.doStreamCalls).toHaveLength(0);
  });

  // Checkpoint review: once the reply has started, the request's abort still reaches the main call
  it("relays the request's abort to the main call after the first content chunk", async () => {
    const request = new AbortController();
    const main = new MockLanguageModelV4({
      doStream: async () => ({
        stream: streamOf(
          [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Hi" },
          ],
          200,
        ),
      }),
    });
    const { model } = wrap(main, answering("never"));
    const { stream } = await model.doStream({ ...OPTIONS, abortSignal: request.signal });
    request.abort();
    expect(main.doStreamCalls[0]!.abortSignal?.aborted).toBe(true);
    await stream.cancel();
  });

  it("aborts the main call when its stream is cancelled", async () => {
    const main = new MockLanguageModelV4({
      doStream: async () => ({
        stream: streamOf(answer("Hi").slice(0, 3), 200),
      }),
    });
    const { model } = wrap(main, answering("never"));
    const { stream } = await model.doStream(OPTIONS);
    await stream.cancel();
    expect(main.doStreamCalls[0]!.abortSignal?.aborted).toBe(true);
  });

  it("passes the fallback's own failure through", async () => {
    const { model } = wrap(rejecting(apiError(529)), rejecting(apiError(503)));
    await expect(model.doStream(OPTIONS)).rejects.toMatchObject({ statusCode: 503 });
  });

  it("passes an empty reply through without falling back", async () => {
    const main = new MockLanguageModelV4({
      doStream: async () => ({
        stream: streamOf([
          { type: "stream-start", warnings: [] },
          { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
        ]),
      }),
    });
    const fallback = answering("never");
    const { model } = wrap(main, fallback);
    const parts = await read((await model.doStream(OPTIONS)).stream);
    expect(parts.at(-1)?.type).toBe("finish");
    expect(fallback.doStreamCalls).toHaveLength(0);
  });

  it("stamps the main model's id when the main answers", async () => {
    const { model, log } = wrap(
      answering("From the main", "claude-sonnet-5-5-20261201"),
      answering("never"),
    );
    const parts = await read((await model.doStream(OPTIONS)).stream);
    expect(textOf(parts)).toBe("From the main");
    expect(modelIds(parts).length).toBeGreaterThan(0);
    expect(new Set(modelIds(parts))).toEqual(new Set([MAIN]));
    expect(log).not.toHaveBeenCalled();
  });

  it("doGenerate falls back on a 503 and reports the fallback's id", async () => {
    const { model } = wrap(rejecting(apiError(503)), answering("From the fallback"));
    const result = await model.doGenerate(OPTIONS);
    expect(result.content).toEqual([{ type: "text", text: "From the fallback" }]);
    expect(result.response?.modelId).toBe(FALLBACK);
  });
});
