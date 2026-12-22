import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";

import { createServer, createServerModuleRunner } from "vite-plus";

// The topic labeller's eval against the real model (7.4b, decision 9). Costs money (about $0.003):
// run by hand, never in CI.
//   vp run kerbie:topics-eval
//   vp run kerbie:topics-eval -- --model claude-sonnet-5-5   (the comparison, cost rule 5)
// Writes evals/kerbie/results/topics-<time>.md. Exits 1 if the gate fails.

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set: the eval calls the real model.");
  process.exit(1);
}
delete process.env.KERBIE_MOCK_MODEL;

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
  const run = await runner.import<typeof import("../evals/kerbie/topics/run.ts")>(
    "/evals/kerbie/topics/run.ts",
  );
  const topics = await runner.import<typeof import("../src/server/kerbie/topics.ts")>(
    "/src/server/kerbie/topics.ts",
  );
  const config = await runner.import<typeof import("../src/server/kerbie/config.ts")>(
    "/src/server/kerbie/config.ts",
  );
  const { toMicros } = await runner.import<typeof import("../src/server/kerbie/cost.ts")>(
    "/src/server/kerbie/cost.ts",
  );
  const { createAnthropic } = await import("@ai-sdk/anthropic");

  const arg = (name: string) => process.argv.find((_, i) => process.argv[i - 1] === name);
  const model = arg("--model") ?? config.KERBIE_TOPICS.model;
  const thinking =
    model === config.KERBIE_TOPICS.model
      ? config.KERBIE_TOPICS.thinking
      : config.chatSettingsFor(model).thinking;
  const anthropic = createAnthropic();
  const cases = run.loadTopicCases(new URL("../evals/kerbie/topics/cases.json", import.meta.url));
  console.log(`${cases.length} topic cases on ${model}…`);

  const runs = await run.runTopicsEval(cases, async (context) => {
    const label = await topics.labelTopic(context, { model: anthropic(model), thinking });
    const usage = label.usage;
    const costMicros = usage
      ? toMicros(
          config.costUsd(model, {
            noCache: usage.inputTokenDetails.noCacheTokens ?? usage.inputTokens ?? 0,
            cacheRead: usage.inputTokenDetails.cacheReadTokens ?? 0,
            cacheWrite: usage.inputTokenDetails.cacheWriteTokens ?? 0,
            output: usage.outputTokens ?? 0,
          }),
        )
      : 0;
    return { ...label, costMicros };
  });

  const report = run.renderTopicsReport(model, runs);
  console.log(`\n${report}`);
  const dir = new URL("../evals/kerbie/results/", import.meta.url);
  await mkdir(dir, { recursive: true });
  const file = new URL(`topics-${new Date().toISOString().replace(/[:.]/g, "-")}.md`, dir);
  await writeFile(file, report);
  console.log(`Report: evals/kerbie/results/${file.pathname.split("/").pop()}`);
  if (!run.scoreTopics(runs).gate) code = 1;
} catch (error) {
  code = 1;
  console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
