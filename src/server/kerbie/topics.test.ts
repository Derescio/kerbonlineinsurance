import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { kerbieTopics } from "#/server/db/schema/values";

import {
  LABELLED_TOPICS,
  NOT_SOLD_TOPICS,
  TOPICS_PROMPT,
  TOPIC_LABELS,
  labelTopic,
  mockTopic,
  topicContext,
} from "./topics";

// The topic list and what the labeller reads (7.4b, decisions 1, 2 and 5)

describe("the topic list", () => {
  it("has unique keys, a label for each, and never offers unlabelled to the model", () => {
    expect(new Set(kerbieTopics).size).toBe(kerbieTopics.length);
    expect(Object.keys(TOPIC_LABELS).sort()).toEqual([...kerbieTopics].sort());
    expect(LABELLED_TOPICS).not.toContain("unlabelled");
    expect(LABELLED_TOPICS).toHaveLength(kerbieTopics.length - 1);
    for (const key of NOT_SOLD_TOPICS) expect(kerbieTopics).toContain(key);
  });

  it("names every topic in the prompt, which holds no per-request data", () => {
    for (const key of LABELLED_TOPICS) expect(TOPICS_PROMPT).toContain(`- ${key}:`);
    expect(TOPICS_PROMPT).not.toContain("unlabelled");
    expect(TOPICS_PROMPT).not.toMatch(/\d/);
  });
});

describe("topicContext", () => {
  it("reads the last question and the reply before it, each cut to 500 characters", () => {
    const context = topicContext([
      { role: "user", text: "first question" },
      { role: "assistant", text: "a".repeat(600) },
      { role: "user", text: "b".repeat(600) },
    ]);
    expect(context).toBe(`Kerbie said: ${"a".repeat(500)}\n\nCustomer asked: ${"b".repeat(500)}`);
    expect(context).not.toContain("first question");
  });

  it("is just the question when nothing came before it", () => {
    expect(topicContext([{ role: "user", text: " Do you do van cover? " }])).toBe(
      "Customer asked: Do you do van cover?",
    );
  });

  it("is null when there's no question to label", () => {
    expect(topicContext([])).toBeNull();
    expect(topicContext([{ role: "user", text: "   " }])).toBeNull();
    expect(topicContext([{ role: "assistant", text: "Hello" }])).toBeNull();
  });
});

describe("mockTopic", () => {
  it("reads a few keywords from the question only", () => {
    expect(mockTopic("Customer asked: what's my excess")).toBe("excess");
    expect(mockTopic("Customer asked: do you do pet insurance")).toBe("pet");
    expect(mockTopic("Kerbie said: your claim is open\n\nCustomer asked: hello")).toBe("other");
  });
});

// The labelling call (7.4b, decision 3): structured output from the list, 5 s, never a retry
describe("labelTopic", () => {
  const USAGE = {
    inputTokens: { total: 400, noCache: 400, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 8, text: 8, reasoning: 0 },
  };
  const answering = (text: string) =>
    new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: USAGE,
        warnings: [],
      }),
    });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns the model's topic and its usage", async () => {
    const label = await labelTopic("Customer asked: travel cover?", {
      model: answering('{"result":"travel"}'),
    });
    expect(label).toMatchObject({ topic: "travel", failed: false });
    expect(label.usage?.inputTokens).toBe(400);
  });

  it("is unlabelled when the model fails, and logs the class only, never the question", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new TypeError("provider said: Customer asked: SECRET-QUESTION");
      },
    });
    expect(await labelTopic("Customer asked: SECRET-QUESTION", { model })).toEqual({
      topic: "unlabelled",
      usage: null,
      failed: true,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("SECRET-QUESTION");
  });

  it("is unlabelled when the model answers off the list", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const label = await labelTopic("Customer asked: hi", { model: answering('{"result":"cars"}') });
    expect(label.topic).toBe("unlabelled");
  });
});
