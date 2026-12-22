import { existsSync } from "node:fs";

import { createServer, createServerModuleRunner } from "vite-plus";

import { databaseHost } from "./database-host.ts";

// What Kerbie cost and how it went, per London day (7.3, decision 14). Read-only, no text:
//   vp run kerbie:usage              the last 7 days
//   vp run kerbie:usage -- --days 30
// Locally the database is .env.local's (Neon `dev`, which is also staging); a DATABASE_URL set in
// the shell wins, so `prod` is an explicit choice.

const args = process.argv.slice(2);
const daysAt = args.indexOf("--days");
const days = daysAt === -1 ? 7 : Number(args[daysAt + 1]);
if (!Number.isInteger(days) || days < 1 || days > 400) {
  console.error("Usage: vp run kerbie:usage -- [--days 1..400]");
  process.exit(1);
}

const shellUrl = process.env.DATABASE_URL;
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (shellUrl) process.env.DATABASE_URL = shellUrl;
const host = databaseHost(process.env.DATABASE_URL ?? "");
if (!host) {
  console.error("DATABASE_URL is not set or not a valid URL.");
  process.exit(1);
}
console.log(`Database: ${host}`);

const server = await createServer({
  configFile: false,
  appType: "custom",
  logLevel: "error",
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });

const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(4)}`;
const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const ms = (value: number | null) => (value === null ? "–" : `${value} ms`);

let code = 0;
try {
  const report = await runner.import<typeof import("../src/server/data/ai-usage-report.ts")>(
    "/src/server/data/ai-usage-report.ts",
  );
  const settings = await runner.import<typeof import("../src/server/data/kerbie-settings.ts")>(
    "/src/server/data/kerbie-settings.ts",
  );
  const spend = await runner.import<typeof import("../src/server/data/ai-spend.ts")>(
    "/src/server/data/ai-spend.ts",
  );
  const db = await runner.import<typeof import("../src/server/db/client.ts")>(
    "/src/server/db/client.ts",
  );

  const rows = await report.usageReport(days);
  if (rows.length === 0) console.log(`No Kerbie turns in the last ${days} days.`);
  for (const row of rows) {
    const { ok, length, aborted, error } = row.outcomes;
    console.log(
      `\n${row.day}  ${row.turns} turns  ${usd(row.costMicros)}  (avg ${usd(row.avgCostMicros)}, p95 ${usd(row.p95CostMicros)})`,
    );
    console.log(
      `  cache read ${pct(row.cacheReadShare)} of input · first word p50 ${ms(row.ttftP50)}, p95 ${ms(row.ttftP95)}`,
    );
    console.log(
      `  outcomes: ok ${ok}, length ${length}, aborted ${aborted}, error ${error} · fallbacks ${row.fellBack} · don't know ${pct(row.dontKnowRate)} · contact us ${pct(row.handoffRate)}`,
    );
    console.log(`  topic labels cost ${usd(row.labellingMicros)}`);
    for (const page of row.topPages) {
      console.log(
        `  ${String(page.turns).padStart(5)}  ${(page.page ?? "(no page)").padEnd(40)} don't know ${pct(page.dontKnowRate)}`,
      );
    }
  }

  // What people asked about (7.4b): anonymous counts, the labels Phase 9's promotions view reads
  const topics = await runner.import<typeof import("../src/server/kerbie/topics.ts")>(
    "/src/server/kerbie/topics.ts",
  );
  const counts = await report.topicReport(7);
  console.log(`
Topics, last 7 days${counts.length ? "" : ": none labelled"}`);
  for (const count of counts) {
    console.log(
      `  ${String(count.questions).padStart(5)}  ${topics.TOPIC_LABELS[count.topic].padEnd(24)} answered ${pct(count.answeredRate)} · contact us ${pct(count.handedOffRate)}`,
    );
  }

  const { dailyCapMicros } = await settings.getKerbieSettings();
  const today = await spend.globalSpendToday();
  console.log(
    `\nToday (London): ${usd(today.spentMicros)} spent + ${usd(today.reservedMicros)} held, of a ${usd(dailyCapMicros)} cap.`,
  );
  await db.closeDb();
} catch (error) {
  code = 1;
  console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
