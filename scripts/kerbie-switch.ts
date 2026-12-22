import { existsSync } from "node:fs";

import { createServer, createServerModuleRunner } from "vite-plus";

import { AuditKeyError, parseKeys } from "../src/server/audit/chain.ts";
import { auditKeysSourceProblem } from "./audit-keys-source.ts";
import { databaseHost } from "./database-host.ts";

// Kerbie's kill switch (7.2, decision 14), with no redeploy:
//   vp run kerbie:switch -- off
//   vp run kerbie:switch -- on
// Locally the database is .env.local's (Neon `dev`, which is also staging). A DATABASE_URL set in
// the shell wins, with the shell's own audit keys, so `prod` is an explicit choice (as make-admin).

const state = process.argv.slice(2).find((arg) => arg === "on" || arg === "off");
if (!state) {
  console.error("Usage: vp run kerbie:switch -- on|off");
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

// Through Vite's module runner, so the app's own `#/` imports resolve (as marketing:files does)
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
  const settings = await runner.import<typeof import("../src/server/data/kerbie-settings.ts")>(
    "/src/server/data/kerbie-settings.ts",
  );
  const db = await runner.import<typeof import("../src/server/db/client.ts")>(
    "/src/server/db/client.ts",
  );
  await settings.setKerbieEnabled(state === "on", "the kerbie:switch script", keys);
  await db.closeDb();
  console.log(
    `Kerbie is now ${state.toUpperCase()}. Every server follows within ${settings.KERBIE_SETTINGS_CACHE_MS / 1000} seconds.`,
  );
} catch (error) {
  code = 1;
  console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
