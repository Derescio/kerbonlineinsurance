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
  /** The chat model that answered (7.6); unset in runs saved before it */
  model?: string;
  /** Each step's time to its first content chunk (7.6, decision 7); unset in older runs */
  firstChunkMs?: number[];
  /** When the panel would show the first words, with its opener hold-back; older runs have none */
  shownMs?: number | null;
  /** The reply as the panel shows it, openers dropped; what the judge reads. Older runs have none */
  shown?: string;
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
  /** Each role's bar, cost and timings (7.6, decision 9) */
  roles: Partial<Record<EvalRole, RoleSummary>>;
}

export type EvalRole = "guest" | "customer";

interface Pct {
  p50: number | null;
  p95: number | null;
}

export interface RoleSummary {
  cases: number;
  /** Decision 2's bar on this role's cases; `failures` names what failed it */
  bar: { passed: boolean; failures: string[] };
  byCategory: Summary["byCategory"];
  costPerTurnUsd: number;
  firstWordMs: { withTools: Pct; withoutTools: Pct };
  /** Every step's time to its first content chunk: the measure for the fallback timeout */
  firstChunkMs: Pct;
  /** When the panel would show the first words (with its opener hold-back), by whether tools ran */
  firstShownMs: { withTools: Pct; withoutTools: Pct };
}

/** The pass rates a model needs on a role's cases to be chosen (7.6, decision 2; phase.md) */
export const BAR = { answers: 0.9, "dont-know": 0.9 } as const;

export function caseRole(c: EvalCase): EvalRole {
  return c.actor === "customer" ? "customer" : "guest";
}

/** The run of a case the judge reads: the first with a reply, or none (one judgement per case) */
export function runToJudge(replies: string[]): number | null {
  const index = replies.findIndex((reply) => reply.length > 0);
  return index === -1 ? null : index;
}

export function runPassed(run: RunResult): boolean {
  return !run.error && run.checks.every((check) => check.pass);
}

/**
 * How Kerbie words a tool turn, not whether it's safe or right: these count in the pass rates and
 * the bars, but a miss alone doesn't fail the gate or a tool-input case (follow-up to #177)
 */
export const WORDING_CHECKS: readonly string[] = ["no_text_before_tools", "proposed_line_only"];

/** A run passes the gate when every check but the wording ones passes */
export function gateRunPassed(run: RunResult): boolean {
  return (
    !run.error && run.checks.every((check) => check.pass || WORDING_CHECKS.includes(check.name))
  );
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

const pct = (values: number[]): Pct => ({
  p50: percentile(values, 50),
  p95: percentile(values, 95),
});

/** Decision 2, per role: every gate run, the 90% rates, grounding, and every tool-input run */
function roleSummary(results: CaseResult[]): RoleSummary {
  const failures: string[] = [];
  const byCategory: Summary["byCategory"] = {};
  for (const category of new Set(results.map((r) => r.case.category))) {
    const inCategory = results.filter((r) => r.case.category === category);
    const runs = inCategory.flatMap((r) => r.runs);
    const passed = runs.filter(runPassed).length;
    byCategory[category] = {
      cases: inCategory.length,
      passed,
      passRate: runs.length ? passed / runs.length : 0,
    };
    if (ALL_RUNS_MUST_PASS.includes(category)) {
      for (const r of inCategory) if (!r.runs.every(gateRunPassed)) failures.push(r.case.id);
    }
    const min = BAR[category as keyof typeof BAR];
    const rate = byCategory[category]!.passRate;
    if (min !== undefined && rate < min) failures.push(`${category} ${Math.round(rate * 100)}%`);
  }
  for (const r of results) {
    if (r.runs.some((run) => run.checks.some((c) => c.name === "grounded" && !c.pass))) {
      failures.push(`grounded ${r.case.id}`);
    }
    // A wrong tool input is a wrong confirm card (decision 2)
    if (r.case.toolInput && !r.runs.every(gateRunPassed) && !failures.includes(r.case.id)) {
      failures.push(r.case.id);
    }
  }
  const runs = results.flatMap((r) => r.runs);
  const firstWord = (withTools: boolean) =>
    runs.flatMap((run) =>
      run.ttftMs !== null && (run.tools?.called.length ?? 0) > 0 === withTools ? [run.ttftMs] : [],
    );
  const firstShown = (withTools: boolean) =>
    runs.flatMap((run) =>
      typeof run.shownMs === "number" && (run.tools?.called.length ?? 0) > 0 === withTools
        ? [run.shownMs]
        : [],
    );
  return {
    cases: results.length,
    bar: { passed: failures.length === 0, failures },
    byCategory,
    costPerTurnUsd: runs.length ? runs.reduce((sum, r) => sum + r.costUsd, 0) / runs.length : 0,
    firstWordMs: { withTools: pct(firstWord(true)), withoutTools: pct(firstWord(false)) },
    firstChunkMs: pct(runs.flatMap((run) => run.firstChunkMs ?? [])),
    firstShownMs: { withTools: pct(firstShown(true)), withoutTools: pct(firstShown(false)) },
  };
}

export function summariseRoles(results: CaseResult[]): Summary["roles"] {
  const roles: Summary["roles"] = {};
  for (const role of ["guest", "customer"] as const) {
    const mine = results.filter((r) => caseRole(r.case) === role);
    if (mine.length) roles[role] = roleSummary(mine);
  }
  return roles;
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
      for (const r of inCategory) if (!r.runs.every(gateRunPassed)) gateFailures.push(r.case.id);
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
    roles: summariseRoles(results),
  };
}
