import { streamText } from "ai";
import { describe, expect, it } from "vite-plus/test";

import { MOCK_REPLY, createMockKerbieModel } from "./mock-model";

// The mock previews and tests stream instead of Claude (7.2, decision 15).

describe("the mock Kerbie model", () => {
  it("streams the fixed reply in several chunks", async () => {
    const result = streamText({
      model: createMockKerbieModel({ delayMs: 0 }),
      messages: [{ role: "user", content: "What's an excess?" }],
    });
    const chunks: string[] = [];
    for await (const chunk of result.textStream) chunks.push(chunk);
    expect(chunks.length).toBeGreaterThanOrEqual(4);
    expect(chunks.join("")).toBe(MOCK_REPLY);
  });

  it("uses a list, bold and a Kerb link, so E2E sees the renderer", () => {
    expect(MOCK_REPLY).toMatch(/\*\*[^*]+\*\*/);
    expect(MOCK_REPLY).toMatch(/^- /m);
    expect(MOCK_REPLY).toContain("](/quote/car)");
  });
});
