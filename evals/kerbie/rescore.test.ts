import { describe, expect, it } from "vite-plus/test";

import type { EvalCase } from "./case";
import { rescore } from "./rescore";
import type { CaseResult } from "./summary";

// Re-running today's code checks on a saved run's replies: free, no model call, so two runs
// can be compared on the same checks after the checks improve.

const kase = (overrides: Partial<EvalCase> = {}): EvalCase => ({
  id: "K101",
  category: "dont-know",
  question: "Can I insure a jet ski?",
  expected: "Says it doesn't know.",
  must: [],
  must_not: [],
  source: null,
  ...overrides,
});

const saved = (c: EvalCase, reply: string): CaseResult => ({
  case: c,
  runs: [
    {
      reply,
      // What an older version of the checks said
      checks: [{ name: "offers_contact_us", pass: false }],
      judge: null,
      ttftMs: 300,
      totalMs: 800,
      usage: { noCache: 10, cacheRead: 2800, cacheWrite: 0, output: 60 },
      costUsd: 0.0001,
      judgeCostUsd: 0,
    },
  ],
});

describe("rescore", () => {
  it("replaces each run's checks with today's, keeping everything else", () => {
    const reply =
      "I don't know the answer to that, and I'd rather not guess. You can email hello@kerb.opsedsolutions.com.";
    const [result] = rescore([saved(kase(), reply)], [kase()]);
    expect(result!.runs[0]!.checks.every((check) => check.pass)).toBe(true);
    expect(result!.runs[0]!.ttftMs).toBe(300);
    expect(result!.runs[0]!.reply).toBe(reply);
  });

  it("uses the case files as they are now, so a corrected pattern applies", () => {
    const old = kase({ must_not: ["pet insurance (is|covers)"] });
    const now = kase({ must_not: ["pet insurance (is|covers)\\b"] });
    const reply =
      "I don't know the answer to that, and I'd rather not guess. Pet insurance isn't something I can speak to. Contact us.";
    const [result] = rescore([saved(old, reply)], [now]);
    expect(result!.runs[0]!.checks.find((c) => c.name.startsWith("must_not"))?.pass).toBe(true);
  });

  it("drops a saved case that no longer exists", () => {
    expect(rescore([saved(kase(), "x")], [])).toEqual([]);
  });
});
