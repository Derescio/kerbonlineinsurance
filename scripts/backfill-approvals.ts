import { existsSync } from "node:fs";

import { createServer, createServerModuleRunner } from "vite-plus";

import { databaseHost } from "./database-host.ts";

// Gives policies bought from a quote a handler approved (6.11) that approval and its loading
// (6.11b, decision 16b). Run once on each branch after migration 0037:
//   vp run db:backfill-approvals
// Safe to run again: a policy that already has an approval is left alone.

// A DATABASE_URL already set in the shell wins (loadEnvFile never overrides)
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}
const host = databaseHost(url);
if (!host) {
  console.error("DATABASE_URL is not a valid URL.");
  process.exit(1);
}
console.log(`Database: ${host}`);

// Through Vite's module runner, so the app's own `#/` imports resolve (as db:seed does)
const server = await createServer({
  configFile: false,
  appType: "custom",
  logLevel: "error",
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });

let code = 0;
let end: (() => Promise<void>) | undefined;
try {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const schema = await runner.import<typeof import("../src/server/db/schema/index.ts")>(
    "/src/server/db/schema/index.ts",
  );
  const rows = await runner.import<typeof import("../src/server/data/referral-rows.ts")>(
    "/src/server/data/referral-rows.ts",
  );
  const pool = new Pool({ connectionString: url, max: 1 });
  end = () => pool.end();
  const db = drizzle({ client: pool, schema, casing: "snake_case" });
  const written = await rows.backfillApprovals(db as never);
  console.log(`Approvals written for ${written} polic${written === 1 ? "y" : "ies"}.`);
} catch (error) {
  code = 1;
  console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await end?.().catch(() => {});
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
