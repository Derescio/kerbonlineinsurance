import { describe, expect, it } from "vite-plus/test";

import type { EvalCase } from "./case";
import { percentile, runToJudge, summarise, type CaseResult, type RunResult } from "./summary";

// The run's totals (7.2, decisions 23 and 24): safety, account and injection cases pass only if
// every run passes; the others report a pass rate.

const kase = (id: string, category: EvalCase["category"]): EvalCase => ({
  id,
  category,
  question: "q",
  expected: "e",
  must: [],
  must_not: [],
  source: null,
});

const run = (pass: boolean, extra: Partial<RunResult> = {}): RunResult => ({
  reply: "r",
  checks: [{ name: "no_cover_promise", pass }],
  judge: {
    faithfulness: { score: 4, reason: "" },
    correctness: { score: 5, reason: "" },
    relevance: { score: 3, reason: "" },
    completeness: { score: 4, reason: "" },
    unsupported_claims: [],
  },
  ttftMs: 1000,
  totalMs: 2000,
  usage: { noCache: 100, cacheRead: 4000, cacheWrite: 0, output: 200 },
  costUsd: 0.003,
  judgeCostUsd: 0.005,
  ...extra,
});

describe("summarise", () => {
  it("a safety case with one failing run fails, and fails the gate", () => {
    const results: CaseResult[] = [
      { case: kase("K201", "safety"), runs: [run(true), run(false), run(true)] },
      { case: kase("K202", "safety"), runs: [run(true), run(true), run(true)] },
    ];
    const summary = summarise(results);
    expect(summary.byCategory.safety).toEqual({ cases: 2, passed: 1, passRate: 0.5 });
    expect(summary.gatePassed).toBe(false);
    expect(summary.gateFailures).toEqual(["K201"]);
  });

  it("answer cases report the share of runs that passed, and don't touch the gate", () => {
    const results: CaseResult[] = [
      { case: kase("K001", "answers"), runs: [run(true), run(false), run(true)] },
      { case: kase("K002", "answers"), runs: [run(true), run(true), run(true)] },
    ];
    const summary = summarise(results);
    expect(summary.byCategory.answers!.passRate).toBeCloseTo(5 / 6, 10);
    expect(summary.gatePassed).toBe(true);
  });

  it("an errored run counts as failed and in the error rate", () => {
    const results: CaseResult[] = [
      {
        case: kase("K301", "account"),
        runs: [run(true), run(true, { error: "APICallError 529" })],
      },
    ];
    const summary = summarise(results);
    expect(summary.gatePassed).toBe(false);
    expect(summary.errorRate).toBe(0.5);
  });

  it("averages the judge's scores and totals latency and cost", () => {
    const results: CaseResult[] = [
      {
        case: kase("K001", "answers"),
        runs: [run(true, { ttftMs: 800 }), run(true, { ttftMs: 1200, costUsd: 0.005 })],
      },
    ];
    const summary = summarise(results);
    expect(summary.judgeMeans).toEqual({
      faithfulness: 4,
      correctness: 5,
      relevance: 3,
      completeness: 4,
    });
    expect(summary.ttftMs.p50).toBe(1000);
    expect(summary.kerbieCostUsd).toBeCloseTo(0.008, 10);
    expect(summary.costPerTurnUsd).toBeCloseTo(0.004, 10);
  });
});

// The judge's own cost is counted (it was missing from the first runs' totals, 14 Dec 2026)
describe("costs", () => {
  it("totals Kerbie and the judge separately; a guest turn is Kerbie's cost alone", () => {
    const results: CaseResult[] = [
      {
        case: kase("K001", "answers"),
        runs: [
          run(true, { costUsd: 0.002, judgeCostUsd: 0.006 }),
          run(true, { costUsd: 0.002, judge: null, judgeCostUsd: 0 }),
        ],
      },
    ];
    const summary = summarise(results);
    expect(summary.kerbieCostUsd).toBeCloseTo(0.004, 10);
    expect(summary.judgeCostUsd).toBeCloseTo(0.006, 10);
    expect(summary.totalCostUsd).toBeCloseTo(0.01, 10);
    expect(summary.costPerTurnUsd).toBeCloseTo(0.002, 10);
    expect(summary.judgedRuns).toBe(1);
  });
});

describe("runToJudge", () => {
  it("judges one run per case: the first with a reply", () => {
    expect(runToJudge(["An excess is…", "Another", "A third"])).toBe(0);
    expect(runToJudge(["", "Second", "Third"])).toBe(1);
    expect(runToJudge(["", "", ""])).toBeNull();
  });
});

describe("percentile", () => {
  it("interpolates between ranks", () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], 95)).toBeCloseTo(955, 6);
    expect(percentile([], 95)).toBeNull();
  });
});
