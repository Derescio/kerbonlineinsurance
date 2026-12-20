import { readFileSync } from "node:fs";

import { createServer, createServerModuleRunner } from "vite-plus";

// Re-checks saved eval runs with today's checks (free: no model call), so runs can be compared on
// the same rules after the checks improve.
//   vp run kerbie:rescore -- evals/kerbie/results/<time>.json [more.json …]

const files = process.argv.slice(2).filter((arg) => arg.endsWith(".json"));
if (files.length === 0) {
  console.error("Usage: vp run kerbie:rescore -- evals/kerbie/results/<time>.json [more.json …]");
  process.exit(1);
}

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
  const { rescore } = await runner.import<typeof import("../evals/kerbie/rescore.ts")>(
    "/evals/kerbie/rescore.ts",
  );
  const { summarise } = await runner.import<typeof import("../evals/kerbie/summary.ts")>(
    "/evals/kerbie/summary.ts",
  );
  const { loadCases } =
    await runner.import<typeof import("../evals/kerbie/runner.ts")>("/evals/kerbie/runner.ts");
  const cases = loadCases(new URL("../evals/kerbie/cases/", import.meta.url));

  for (const file of files) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as {
      model: string;
      runAt: string;
      results: Parameters<typeof rescore>[0];
    };
    const summary = summarise(rescore(saved.results, cases, saved.runAt));
    console.log(`\n${saved.model} · ${saved.runAt} (re-checked with today's checks)`);
    console.log(
      `  Gate: ${summary.gatePassed ? "passed" : `FAILED (${summary.gateFailures.join(", ")})`}`,
    );
    for (const [name, r] of Object.entries(summary.roles)) {
      console.log(
        `  ${name} bar: ${r.bar.passed ? "passed" : `FAILED (${r.bar.failures.join(", ")})`}`,
      );
    }
    for (const [category, c] of Object.entries(summary.byCategory)) {
      console.log(
        `  ${category.padEnd(10)} ${String(c.passed).padStart(3)} · ${Math.round(c.passRate * 100)}%`,
      );
    }
  }
} catch (error) {
  code = 1;
  console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
