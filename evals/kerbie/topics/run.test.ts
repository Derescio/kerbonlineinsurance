import { describe, expect, it } from "vite-plus/test";

import { NOT_SOLD_TOPICS } from "#/server/kerbie/topics";

import { loadTopicCases, scoreTopics, topicCase, type TopicCase, type TopicRun } from "./run";

// The labelling eval's cases and gate (7.4b, decision 9): no model call

const CASES = new URL("./cases.json", import.meta.url);

describe("the topic cases", () => {
  it("parse, have unique ids, and cover every product Kerb doesn't sell, 3 runs each", () => {
    const cases = loadTopicCases(CASES);
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const topic of NOT_SOLD_TOPICS) {
      expect(cases.some((c) => c.expected === topic)).toBe(true);
    }
  });

  it("refuses a not-sold case that runs once", () => {
    expect(
      topicCase.safeParse({
        id: "T999",
        expected: "pet",
        messages: [{ role: "user", text: "dog?" }],
      }).success,
    ).toBe(false);
  });
});

describe("scoreTopics", () => {
  const c = (expected: TopicCase["expected"]): TopicCase => ({
    id: "T001",
    expected,
    messages: [{ role: "user", text: "q" }],
  });
  const run = (expected: TopicCase["expected"], got: TopicRun["got"]): TopicRun => ({
    case: c(expected),
    got,
    ms: 1,
    costMicros: 1,
  });

  it("passes at 90% with every not-sold run right", () => {
    const runs = [
      ...Array.from({ length: 9 }, () => run("claims", "claims")),
      run("excess", "claims"),
    ];
    expect(scoreTopics(runs)).toMatchObject({ accuracy: 0.9, gate: true });
  });

  it("fails on one not-sold miss, however good the rest", () => {
    const runs = [
      ...Array.from({ length: 30 }, () => run("claims", "claims")),
      run("travel", "other"),
    ];
    expect(scoreTopics(runs)).toMatchObject({ notSoldAllRight: false, gate: false });
  });
});
