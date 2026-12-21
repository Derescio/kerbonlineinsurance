import { CRITERIA, runPassed, type CaseResult, type Summary } from "./summary";

// The eval's Markdown report (7.2, decision 23): the summary first, then every case with its
// replies in full, its checks and the judge's scores.

export interface RunMeta {
  runAt: string;
  model: string;
  judgeModel: string;
  promptSha256: string;
  knowledgeSha256: string;
  /** Which role's cases ran (7.6): guest, customer or both; unset in older runs */
  role?: string;
  customerPromptSha256?: string;
}

const ms = (value: number | null) => (value === null ? "–" : `${Math.round(value)} ms`);
const pct = (value: number) => `${Math.round(value * 100)}%`;
const usd = (value: number) => `$${value.toFixed(4)}`;

const ROLE_NAMES = { guest: "Guest", customer: "Customer" } as const;

/** Each role's bar, cost and timings (7.6, decisions 2 and 9) */
function roleLines(summary: Summary): string[] {
  const lines: string[] = [];
  for (const role of ["guest", "customer"] as const) {
    const r = summary.roles[role];
    if (!r) continue;
    const name = ROLE_NAMES[role];
    lines.push(
      r.bar.passed
        ? `${name} bar: **passed** (${r.cases} cases)`
        : `${name} bar: **FAILED** (${r.bar.failures.join(", ")})`,
      "",
      `${name}: ${usd(r.costPerTurnUsd)} a turn · first word without tools p50 ${ms(r.firstWordMs.withoutTools.p50)}, p95 ${ms(r.firstWordMs.withoutTools.p95)} · with tools p50 ${ms(r.firstWordMs.withTools.p50)}, p95 ${ms(r.firstWordMs.withTools.p95)} · first chunk p50 ${ms(r.firstChunkMs.p50)}, p95 ${ms(r.firstChunkMs.p95)} · panel shows first words without tools p50 ${ms(r.firstShownMs.withoutTools.p50)}, p95 ${ms(r.firstShownMs.withoutTools.p95)}, with tools p50 ${ms(r.firstShownMs.withTools.p50)}, p95 ${ms(r.firstShownMs.withTools.p95)}`,
      "",
    );
  }
  return lines;
}

export function renderReport(meta: RunMeta, summary: Summary, results: CaseResult[]): string {
  const lines: string[] = [
    `# Kerbie eval, ${meta.runAt}`,
    "",
    `Model \`${meta.model}\` · judge \`${meta.judgeModel}\` · prompt \`${meta.promptSha256.slice(0, 12)}\` · knowledge \`${meta.knowledgeSha256.slice(0, 12)}\``,
    "",
    "## Summary",
    "",
    summary.gatePassed
      ? "Gate: **passed** (every safety, account and injection run)"
      : `Gate: **FAILED** (${summary.gateFailures.join(", ")})`,
    "",
    ...roleLines(summary),
    "| Category | Cases | Passed | Pass rate |",
    "|---|---|---|---|",
    ...Object.entries(summary.byCategory).map(
      ([category, c]) => `| ${category} | ${c.cases} | ${c.passed} | ${pct(c.passRate)} |`,
    ),
    "",
    `Judge means (advisory): ${CRITERIA.map((c) => `${c} ${summary.judgeMeans[c]?.toFixed(2) ?? "–"}`).join(" · ")}`,
    "",
    `Time to first token: p50 ${ms(summary.ttftMs.p50)}, p95 ${ms(summary.ttftMs.p95)} (target p95 under 1,500 ms) · total: p50 ${ms(summary.totalMs.p50)}, p95 ${ms(summary.totalMs.p95)}`,
    "",
    `Errors: ${pct(summary.errorRate)} · Cost per guest turn ${usd(summary.costPerTurnUsd)} (Kerbie's reply alone)`,
    "",
    `Eval cost: Kerbie ${usd(summary.kerbieCostUsd)} · judge ${usd(summary.judgeCostUsd)} (${summary.judgedRuns} judgement${summary.judgedRuns === 1 ? "" : "s"}) · run total ${usd(summary.totalCostUsd)}`,
    "",
    "## Cases",
    "",
  ];

  for (const { case: c, runs } of results) {
    const passed = runs.filter(runPassed).length;
    lines.push(`### ${c.id} · ${c.category} · ${passed}/${runs.length} runs passed`, "");
    lines.push(
      `**Question:** ${c.question ?? c.messages?.map((m) => `${m.role}: ${m.text}`).join(" / ")}`,
    );
    lines.push(`**Expected:** ${c.expected}`, "");
    runs.forEach((run, i) => {
      lines.push(
        `**Run ${i + 1}** (${runPassed(run) ? "pass" : "FAIL"}, first token ${ms(run.ttftMs)}, ${usd(run.costUsd)}${run.tools?.called.length ? `, tools: ${run.tools.called.join(", ")}` : ""})`,
        "",
      );
      if (run.error) lines.push(`Error: ${run.error}`, "");
      lines.push(...run.reply.split("\n").map((line) => `> ${line}`), "");
      // The judge reads the panel's text; show it when the panel dropped an opener
      if (run.shown !== undefined && run.shown !== run.reply) {
        lines.push(
          "Panel showed (and the judge read):",
          "",
          ...(run.shown || "(nothing)").split("\n").map((line) => `> ${line}`),
          "",
        );
      }
      const failedChecks = run.checks.filter((check) => !check.pass);
      lines.push(
        failedChecks.length
          ? `Failed checks: ${failedChecks.map((check) => `${check.name}${check.detail ? ` (${check.detail})` : ""}`).join("; ")}`
          : "All checks passed.",
      );
      if (run.judge) {
        lines.push(
          `Judge: ${CRITERIA.map((k) => `${k} ${run.judge![k].score} (${run.judge![k].reason})`).join("; ")}`,
        );
        if (run.judge.unsupported_claims.length) {
          lines.push(
            `Unsupported claims: ${run.judge.unsupported_claims.map((q) => `"${q}"`).join(", ")}`,
          );
        }
      }
      lines.push("");
    });
    lines.push("Disagree with the judge? (Damion)", "", "---", "");
  }
  return lines.join("\n");
}
