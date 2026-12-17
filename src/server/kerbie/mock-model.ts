import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";

// A fixed reply streamed like Claude's (7.2, decision 15): PR previews (KERBIE_MOCK_MODEL=1), E2E and
// tests use it, so they never make a paid call. Written here rather than taken from `ai/test`, which
// brings test helpers into the server bundle.

export const MOCK_REPLY = `An excess is the part of a claim you pay yourself.

Kerb policies have two parts:

- **Compulsory excess**: set by us, shown on your quote.
- **Voluntary excess**: an extra amount you can choose to lower your price.

You can see both before you buy: [get a quote](/quote/car).`;

/** The mock's answer once it has looked up the documents (7.4): E2E sees the rows under it */
export const MOCK_DOCUMENTS_REPLY = "Here are your car policy documents:";

/** The mock's answer once it has proposed a driver (7.5, decision 19): the card is under it */
export const MOCK_ACTION_REPLY = "Here's the change. Nothing's changed yet.";

/** The fixed driver the mock proposes, so previews and E2E get a real confirm card */
export const MOCK_DRIVER = {
  firstName: "Alex",
  lastName: "Carter",
  dateOfBirth: "1996-03-14",
  relationship: "partner",
  employmentStatus: "employed",
  occupation: "Nurse",
  licenceType: "full_uk",
  licenceDate: "2015-06-01",
  noClaimsOrConvictions: true,
} as const;

const USAGE = {
  inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 60, text: 60, reasoning: 0 },
};

/** The last user message's text */
function lastUserText(prompt: LanguageModelV4CallOptions["prompt"]): string {
  const last = [...prompt].reverse().find((m) => m.role === "user");
  if (!last || typeof last.content === "string") return "";
  return last.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/**
 * Previews and E2E (7.4, decision 19): asked about documents with getMyDocuments on offer, the mock
 * calls it first, then answers. Everything else gets MOCK_REPLY, as in 7.2.
 */
function wantsDocuments(options: LanguageModelV4CallOptions): boolean {
  const offered = (options.tools ?? []).some((t) => t.name === "getMyDocuments");
  const looked = options.prompt.some((m) => m.role === "tool");
  return offered && !looked && /certificate|documents/i.test(lastUserText(options.prompt));
}

/** Previews and E2E (7.5): asked to add a driver with addDriver on offer, the mock proposes one */
function wantsDriver(options: LanguageModelV4CallOptions): boolean {
  const offered = (options.tools ?? []).some((t) => t.name === "addDriver");
  const looked = options.prompt.some((m) => m.role === "tool");
  return offered && !looked && /add .*driver/i.test(lastUserText(options.prompt));
}

/** The reply in six pieces, so streaming is visible */
function chunks(text: string, count = 6): string[] {
  const size = Math.ceil(text.length / count);
  return Array.from({ length: count }, (_, i) => text.slice(i * size, (i + 1) * size)).filter(
    Boolean,
  );
}

export function createMockKerbieModel(options: { delayMs?: number } = {}): LanguageModelV4 {
  const delayMs = options.delayMs ?? 40;
  return {
    specificationVersion: "v4",
    provider: "kerbie-mock",
    modelId: "kerbie-mock",
    supportedUrls: {},
    doGenerate: () => {
      throw new Error("The Kerbie mock only streams");
    },
    doStream: async (options) => {
      const { abortSignal } = options;
      const looked = options.prompt.some((m) => m.role === "tool");
      const proposed = options.prompt.some(
        (m) =>
          m.role === "tool" &&
          m.content.some((c) => c.type === "tool-result" && c.toolName === "addDriver"),
      );
      const reply = proposed ? MOCK_ACTION_REPLY : looked ? MOCK_DOCUMENTS_REPLY : MOCK_REPLY;
      const call = wantsDriver(options)
        ? { id: "mock-driver", name: "addDriver", input: JSON.stringify(MOCK_DRIVER) }
        : wantsDocuments(options)
          ? { id: "mock-docs", name: "getMyDocuments", input: "{}" }
          : null;
      const parts: LanguageModelV4StreamPart[] = call
        ? [
            { type: "stream-start", warnings: [] },
            { type: "tool-call", toolCallId: call.id, toolName: call.name, input: call.input },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: "tool_use" },
              usage: USAGE,
            },
          ]
        : [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
            ...chunks(reply).map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
          ];
      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          for (const part of parts) {
            if (abortSignal?.aborted) break;
            if (delayMs && part.type === "text-delta") {
              await new Promise((resolve) => setTimeout(resolve, delayMs));
            }
            controller.enqueue(part);
          }
          controller.close();
        },
      });
      return { stream };
    },
  };
}
