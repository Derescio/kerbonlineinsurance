import { describe, expect, it } from "vite-plus/test";

import { kerbieTopics } from "#/server/db/schema/values";

import {
  LABELLED_TOPICS,
  NOT_SOLD_TOPICS,
  TOPICS_PROMPT,
  TOPIC_LABELS,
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
