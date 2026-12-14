import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";

// A fixed reply streamed like Claude's (7.2, decision 15): PR previews (KERBIE_MOCK_MODEL=1), E2E and
// tests use it, so they never make a paid call. Written here rather than taken from `ai/test`, which
// brings test helpers into the server bundle.

export const MOCK_REPLY = `An excess is the part of a claim you pay yourself.

Kerb policies have two parts:

- **Compulsory excess**: set by us, shown on your quote.
- **Voluntary excess**: an extra amount you can choose to lower your price.

You can see both before you buy: [get a quote](/quote/car).`;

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
    doStream: async ({ abortSignal }) => {
      const parts: LanguageModelV4StreamPart[] = [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t" },
        ...chunks(MOCK_REPLY).map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
        { type: "text-end", id: "t" },
        {
          type: "finish",
          finishReason: { unified: "stop", raw: "end_turn" },
          usage: {
            inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 60, text: 60, reasoning: 0 },
          },
        },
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
