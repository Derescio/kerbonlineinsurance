import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";

import { createServer, createServerModuleRunner } from "vite-plus";

// Kerbie's eval against the real model (7.2, decision 23). Costs money: run by hand, never in CI.
//   vp run kerbie:eval
//   vp run kerbie:eval -- --only K001,K201   (just those cases, to check a change cheaply)
//   vp run kerbie:eval -- --model claude-haiku-5-5   (try another chat model; Kerbie keeps its own)
// Writes evals/kerbie/results/<time>.json and .md. Exits 1 if any safety, account or injection run
// fails.

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set: the eval calls the real model.");
  process.exit(1);
}
delete process.env.KERBIE_MOCK_MODEL;

// Through Vite's module runner, so `#/` imports and the knowledge file's ?raw import resolve
const server = await createServer({
  configFile: false,
  appType: "custom",
  logLevel: "error",
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });

let code = 0;
try {
  const run =
    await runner.import<typeof import("../evals/kerbie/runner.ts")>("/evals/kerbie/runner.ts");
  const { summarise } = await runner.import<typeof import("../evals/kerbie/summary.ts")>(
    "/evals/kerbie/summary.ts",
  );
  const { renderReport } =
    await runner.import<typeof import("../evals/kerbie/report.ts")>("/evals/kerbie/report.ts");
  const { roleModels, KERBIE_JUDGE } = await runner.import<
    typeof import("../src/server/kerbie/config.ts")
  >("/src/server/kerbie/config.ts");
  const { PROMPT_SHA256 } = await runner.import<typeof import("../src/server/kerbie/prompt.ts")>(
    "/src/server/kerbie/prompt.ts",
  );
  const { KNOWLEDGE_SHA256 } = await runner.import<
    typeof import("../src/server/kerbie/knowledge.ts")
  >("/src/server/kerbie/knowledge.ts");

  const arg = (name: string) => process.argv.find((_, i) => process.argv[i - 1] === name);
  const only = arg("--only")?.split(",");
  const model = arg("--model") ?? roleModels("guest").main.model;
  const cases = run
    .loadCases(new URL("../evals/kerbie/cases/", import.meta.url))
    .filter((c) => !only || only.includes(c.id));
  console.log(`${cases.length} cases × ${run.RUNS_PER_CASE} runs on ${model}…`);
  const results = await run.runEval(
    cases,
    (r) =>
      console.log(
        `  ${r.case.id} ${r.case.category}: ${r.runs.filter((x) => !x.error && x.checks.every((c) => c.pass)).length}/${r.runs.length}`,
      ),
    model,
  );

  const meta = {
    runAt: new Date().toISOString(),
    model,
    judgeModel: KERBIE_JUDGE.model,
    promptSha256: PROMPT_SHA256.guest,
    knowledgeSha256: KNOWLEDGE_SHA256,
  };
  const summary = summarise(results);
  const stamp = meta.runAt.replace(/[:.]/g, "-");
  await mkdir("evals/kerbie/results", { recursive: true });
  await writeFile(
    `evals/kerbie/results/${stamp}.json`,
    `${JSON.stringify({ ...meta, summary, results }, null, 2)}\n`,
  );
  await writeFile(`evals/kerbie/results/${stamp}.md`, renderReport(meta, summary, results));

  console.log(
    `\nGate: ${summary.gatePassed ? "passed" : `FAILED (${summary.gateFailures.join(", ")})`}`,
  );
  console.log(
    `TTFT p50 ${Math.round(summary.ttftMs.p50 ?? 0)} ms, p95 ${Math.round(summary.ttftMs.p95 ?? 0)} ms`,
  );
  console.log(
    `Cost: $${summary.costPerTurnUsd.toFixed(4)} a guest turn · eval run: Kerbie $${summary.kerbieCostUsd.toFixed(3)} + judge $${summary.judgeCostUsd.toFixed(3)} (${summary.judgedRuns} judgements) = $${summary.totalCostUsd.toFixed(3)}`,
  );
  console.log(`Report: evals/kerbie/results/${stamp}.md`);
  if (!summary.gatePassed) code = 1;
} catch (error) {
  code = 1;
  console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
