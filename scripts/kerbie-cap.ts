import { existsSync } from "node:fs";
import { userInfo } from "node:os";

import { createServer, createServerModuleRunner } from "vite-plus";

import { AuditKeyError, parseKeys } from "../src/server/audit/chain.ts";
import { auditKeysSourceProblem } from "./audit-keys-source.ts";
import { databaseHost } from "./database-host.ts";

// Kerbie's global daily spend cap (7.3, decision 5a), with no redeploy:
//   vp run kerbie:cap -- 10     sets it to $10 a London day (writes a kerbie.cap_changed audit row)
//   vp run kerbie:cap           prints the cap and today's spend
// Locally the database is .env.local's (Neon `dev`, which is also staging). A DATABASE_URL set in
// the shell wins, with the shell's own audit keys, so `prod` is an explicit choice (as kerbie:switch).

const arg = process.argv.slice(2).find((a) => a !== "--");
const dollars = arg === undefined ? null : Number(arg);
if (dollars !== null && !(Number.isFinite(dollars) && dollars > 0)) {
  console.error(
    "Usage: vp run kerbie:cap -- <dollars a day, above 0>   (no argument: show the cap)",
  );
  process.exit(1);
}

const shellEnv = { ...process.env };
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const keysProblem = auditKeysSourceProblem(shellEnv, process.env);
if (keysProblem) {
  console.error(keysProblem);
  process.exit(1);
}

let keys;
try {
  keys = parseKeys(process.env.AUDIT_HMAC_KEYS, process.env.AUDIT_HMAC_ACTIVE_VERSION);
} catch (error) {
  if (!(error instanceof AuditKeyError)) throw error;
  console.error(
    `Audit keys are not set or invalid (${error.reason}): see .env.example, "Audit (4.5b)".`,
  );
  process.exit(1);
}

const host = databaseHost(process.env.DATABASE_URL ?? "");
if (!host) {
  console.error("DATABASE_URL is not set or not a valid URL.");
  process.exit(1);
}
console.log(`Database: ${host}`);

// Through Vite's module runner, so the app's own `#/` imports resolve (as kerbie:switch does)
const server = await createServer({
  configFile: false,
  appType: "custom",
  logLevel: "error",
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });

const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

let code = 0;
try {
  const settings = await runner.import<typeof import("../src/server/data/kerbie-settings.ts")>(
    "/src/server/data/kerbie-settings.ts",
  );
  const spend = await runner.import<typeof import("../src/server/data/ai-spend.ts")>(
    "/src/server/data/ai-spend.ts",
  );
  const db = await runner.import<typeof import("../src/server/db/client.ts")>(
    "/src/server/db/client.ts",
  );
  if (dollars !== null) {
    const { before, after } = await settings.setKerbieDailyCap(
      Math.round(dollars * 1_000_000),
      `${userInfo().username} with kerbie:cap`,
      keys,
    );
    console.log(
      `Daily cap ${usd(before)} → ${usd(after)}. Every server follows within ${settings.KERBIE_SETTINGS_CACHE_MS / 1000} seconds.`,
    );
  } else {
    const { dailyCapMicros } = await settings.getKerbieSettings();
    const today = await spend.globalSpendToday();
    console.log(
      `Daily cap ${usd(dailyCapMicros)}. Today (London): spent ${usd(today.spentMicros)}, held for turns in progress ${usd(today.reservedMicros)}.`,
    );
  }
  await db.closeDb();
} catch (error) {
  code = 1;
  console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
