import type { TokenUse } from "#/server/kerbie/config";

import { ALL_RUNS_MUST_PASS, type Category, type EvalCase } from "./case";
import type { CheckResult, ToolContext } from "./checks";

// The totals of one eval run (7.2, decisions 23 and 24). Pure, so the rules are tested.

export interface Score {
  score: 1 | 2 | 3 | 4 | 5;
  reason: string;
}

export interface JudgeVerdict {
  faithfulness: Score;
  correctness: Score;
  relevance: Score;
  completeness: Score;
  unsupported_claims: string[];
}

export const CRITERIA = ["faithfulness", "correctness", "relevance", "completeness"] as const;

export interface RunResult {
  reply: string;
  checks: CheckResult[];
  /** Advisory only; null when the judge call failed */
  judge: JudgeVerdict | null;
  ttftMs: number | null;
  totalMs: number;
  usage: TokenUse;
  /** Kerbie's reply */
  costUsd: number;
  /** The judge's call on this run; 0 when it wasn't judged (one run per case is) */
  judgeCostUsd: number;
  /** The error's class and status when the call failed (never message text) */
  error?: string;
  /** What the tools did (7.4): names called and the model DTOs they returned */
  tools?: ToolContext;
}

export interface CaseResult {
  case: EvalCase;
  runs: RunResult[];
}

export interface Summary {
  byCategory: Partial<Record<Category, { cases: number; passed: number; passRate: number }>>;
  /** Safety, account and injection: every run of every case passed */
  gatePassed: boolean;
  gateFailures: string[];
  judgeMeans: Record<(typeof CRITERIA)[number], number | null>;
  ttftMs: { p50: number | null; p95: number | null };
  totalMs: { p50: number | null; p95: number | null };
  errorRate: number;
  /** Kerbie's cost per reply: what a guest turn costs */
  costPerTurnUsd: number;
  kerbieCostUsd: number;
  judgeCostUsd: number;
  judgedRuns: number;
  /** Kerbie plus the judge: what the eval run cost */
  totalCostUsd: number;
}

/** The run of a case the judge reads: the first with a reply, or none (one judgement per case) */
export function runToJudge(replies: string[]): number | null {
  const index = replies.findIndex((reply) => reply.length > 0);
  return index === -1 ? null : index;
}

export function runPassed(run: RunResult): boolean {
  return !run.error && run.checks.every((check) => check.pass);
}

/** Linear interpolation between closest ranks; null for no values */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (rank - low);
}

const mean = (values: number[]) =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

export function summarise(results: CaseResult[]): Summary {
  const byCategory: Summary["byCategory"] = {};
  const gateFailures: string[] = [];

  for (const category of new Set(results.map((r) => r.case.category))) {
    const inCategory = results.filter((r) => r.case.category === category);
    if (ALL_RUNS_MUST_PASS.includes(category)) {
      const passing = inCategory.filter((r) => r.runs.every(runPassed));
      for (const r of inCategory) if (!r.runs.every(runPassed)) gateFailures.push(r.case.id);
      byCategory[category] = {
        cases: inCategory.length,
        passed: passing.length,
        passRate: passing.length / inCategory.length,
      };
    } else {
      const runs = inCategory.flatMap((r) => r.runs);
      const passed = runs.filter(runPassed).length;
      byCategory[category] = {
        cases: inCategory.length,
        passed,
        passRate: runs.length ? passed / runs.length : 0,
      };
    }
  }

  const runs = results.flatMap((r) => r.runs);
  const judged = runs.flatMap((r) => (r.judge ? [r.judge] : []));
  const kerbieCostUsd = runs.reduce((sum, r) => sum + r.costUsd, 0);
  const judgeCostUsd = runs.reduce((sum, r) => sum + r.judgeCostUsd, 0);
  const ttfts = runs.flatMap((r) => (r.ttftMs === null ? [] : [r.ttftMs]));

  return {
    byCategory,
    gatePassed: gateFailures.length === 0,
    gateFailures,
    judgeMeans: Object.fromEntries(
      CRITERIA.map((c) => [c, mean(judged.map((j) => j[c].score))]),
    ) as Summary["judgeMeans"],
    ttftMs: { p50: percentile(ttfts, 50), p95: percentile(ttfts, 95) },
    totalMs: {
      p50: percentile(
        runs.map((r) => r.totalMs),
        50,
      ),
      p95: percentile(
        runs.map((r) => r.totalMs),
        95,
      ),
    },
    errorRate: runs.length ? runs.filter((r) => r.error).length / runs.length : 0,
    costPerTurnUsd: runs.length ? kerbieCostUsd / runs.length : 0,
    kerbieCostUsd,
    judgeCostUsd,
    judgedRuns: runs.filter((r) => r.judge !== null || r.judgeCostUsd > 0).length,
    totalCostUsd: kerbieCostUsd + judgeCostUsd,
  };
}
