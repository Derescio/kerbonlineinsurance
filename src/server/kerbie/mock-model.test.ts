import { isStepCount, streamText, tool } from "ai";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import {
  MOCK_ACTION_REPLY,
  MOCK_DOCUMENTS_REPLY,
  MOCK_DRIVER,
  MOCK_REPLY,
  createMockKerbieModel,
} from "./mock-model";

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

describe("the mock with tools (7.4)", () => {
  const tools = {
    getMyDocuments: tool({
      description: "documents",
      inputSchema: z.object({}),
      execute: async () => ({ model: { policies: [] }, display: null }),
    }),
  };

  it("asks for documents when a tool is offered, then answers after the result", async () => {
    const result = streamText({
      model: createMockKerbieModel({ delayMs: 0 }),
      messages: [{ role: "user", content: "Where's my certificate of insurance?" }],
      tools,
      stopWhen: isStepCount(3),
    });
    const steps = await result.steps;
    expect(steps[0]!.toolCalls.map((c) => c.toolName)).toEqual(["getMyDocuments"]);
    expect(await result.text).toBe(MOCK_DOCUMENTS_REPLY);
  });

  it("without that tool, a documents question gets the usual reply", async () => {
    const result = streamText({
      model: createMockKerbieModel({ delayMs: 0 }),
      messages: [{ role: "user", content: "Where's my certificate?" }],
    });
    expect(await result.text).toBe(MOCK_REPLY);
  });

  it("any other question gets the usual reply, with tools offered", async () => {
    const result = streamText({
      model: createMockKerbieModel({ delayMs: 0 }),
      messages: [{ role: "user", content: "What's an excess?" }],
      tools,
      stopWhen: isStepCount(3),
    });
    expect(await result.text).toBe(MOCK_REPLY);
    expect((await result.steps).length).toBe(1);
  });
});

describe("the mock proposing a driver (7.5)", () => {
  const seen: unknown[] = [];
  const tools = {
    addDriver: tool({
      description: "driver",
      inputSchema: z.object({}).passthrough(),
      execute: async (input: unknown) => {
        seen.push(input);
        return { model: { proposed: true }, display: null };
      },
    }),
  };

  it("proposes the fixed driver, then says nothing's changed yet", async () => {
    const result = streamText({
      model: createMockKerbieModel({ delayMs: 0 }),
      messages: [{ role: "user", content: "Add a driver to my car policy" }],
      tools,
      stopWhen: isStepCount(3),
    });
    expect(await result.text).toBe(MOCK_ACTION_REPLY);
    expect(seen).toEqual([MOCK_DRIVER]);
  });

  it("without the tool, gets the usual reply", async () => {
    const result = streamText({
      model: createMockKerbieModel({ delayMs: 0 }),
      messages: [{ role: "user", content: "Add a driver to my car policy" }],
    });
    expect(await result.text).toBe(MOCK_REPLY);
  });
});
