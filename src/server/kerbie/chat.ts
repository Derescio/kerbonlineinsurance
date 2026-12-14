import { APICallError, convertToModelMessages, streamText } from "ai";
import type { LanguageModel, UIMessageChunk } from "ai";

import type { Actor } from "#/server/auth/actor";
import { RateLimitError } from "#/server/auth/errors";
import { isKerbieEnabled } from "#/server/data/kerbie-settings";
import { KERBIE_BURST_RULE, KERBIE_DAY_RULE } from "#/server/data/rate-limit-rules";
import { limit, rateLimitSubject } from "#/server/db/rate-limit";
import { clientIp, getTurnstileVerifier } from "#/server/security/turnstile";

import { buildKerbieCall } from "./call";
import { KERBIE_CHAT } from "./config";
import { MAX_BODY_BYTES, parseChatRequest } from "./request";
import { PASS_COOKIE, issuePass, passCookie, signReply, verifyPass } from "./signing";

// POST /api/kerbie/chat and GET /api/kerbie/status (7.2, decisions 6 to 13). The checks run in this
// order, cheapest first, and nothing reaches the model unless every one passes:
//   validate → kill switch → session → rate limit → Turnstile → model
// Logs never hold message text: only the error's class, status and the provider's request id.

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
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel(reason) {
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

  // 2. Kill switch
  if (!(await isKerbieEnabled(now))) return refuse("unavailable");

  // Steps 3 to 6: anything unexpected (the session store, the rate-limit table, a missing API key)
  // is a JSON 502 the panel can offer Retry on. A pass already earned rides along, because the
  // Turnstile token was single-use and is spent.
  let setCookie: string | null = null;
  const failed = () => refuse("failed", {}, setCookie);
  let first: Awaited<ReturnType<typeof firstWordsOrError>>;
  try {
    // 3. Session
    const actor = await (deps.getActor ?? defaultGetActor)(request.headers);

    // 4. Rate limit, every message
    const subject = await rateLimitSubject(actor, request.headers);
    try {
      await limit(`kerbie.burst:${subject}`, KERBIE_BURST_RULE);
      await limit(`kerbie.day:${subject}`, KERBIE_DAY_RULE);
    } catch (error) {
      if (!(error instanceof RateLimitError)) throw error;
      return refuse(error.action === "kerbie.day" ? "daily_limit" : "slow_down");
    }

    // 5. Turnstile, for guests without a valid pass
    if (!actor && !(await verifyPass(readPass(request.headers), now))) {
      const token = parsed.turnstileToken;
      if (!token || !(await getTurnstileVerifier()(token, clientIp(request.headers)))) {
        return refuse("bot_check");
      }
      setCookie = passCookie(await issuePass(now));
    }

    // 6. The model
    const call = buildKerbieCall(actor);
    const result = streamText({
      model: deps.model ?? call.model,
      instructions: call.instructions,
      messages: await convertToModelMessages(parsed.messages),
      tools: call.tools,
      providerOptions: call.providerOptions,
      maxOutputTokens: KERBIE_CHAT.maxOutputTokens,
      maxRetries: 1,
      timeout: { firstChunkMs: 8_000, totalMs: 30_000 },
      abortSignal: request.signal,
      onError: ({ error }) => logFailure(error),
    });

    first = await firstWordsOrError(
      result
        .toUIMessageStream({ sendReasoning: false, onError: () => "Something went wrong." })
        .pipeThrough(signOnFinish(now)),
    );
  } catch (error) {
    logFailure(error);
    return failed();
  }
  if (!first.ok) return failed();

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

export async function handleStatus(now: number = Date.now()): Promise<Response> {
  return Response.json({ available: await isKerbieEnabled(now) }, { headers: NO_STORE });
}
