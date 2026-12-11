import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { createServer, createServerModuleRunner } from "vite-plus";

import { failureLine } from "./reset-two-factor-core.ts";
import { readDevTarget, SeedConfigError } from "./seed/guard.ts";
import { SEED_FROM, SEED_TO } from "./seed/random.ts";

// Writes the marketing files that agree with `dev`'s quotes (6.14, plan/phases/06-account-claims/
// 14-acquisition-channel.md, decisions 19–25). Local only, by hand, after the seed:
//   pnpm marketing:files
// Only ever reads Neon `dev` (the seed's host guard) and only the seed's window, so E2E and preview
// quotes never change the files. Writes into a git-ignored marketing-files/, replacing what's there.
// Prints the database host and counts, never the connection string.

const OUT = "marketing-files";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

let target;
try {
  target = readDevTarget(process.env);
} catch (error) {
  console.error(error instanceof SeedConfigError ? error.message : failureLine(error));
  process.exit(1);
}
console.log(`Database: ${target.host}`);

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
  const read = await runner.import<typeof import("../src/server/data/marketing-fact-rows.ts")>(
    "/src/server/data/marketing-fact-rows.ts",
  );
  const generate = await runner.import<typeof import("./marketing/generate.ts")>(
    "/scripts/marketing/generate.ts",
  );
  const write = await runner.import<typeof import("./marketing/write.ts")>(
    "/scripts/marketing/write.ts",
  );

  const pool = new Pool({ connectionString: target.url, max: 1 });
  end = () => pool.end();
  const db = drizzle({ client: pool, schema, casing: "snake_case" });

  const facts = await read.readMarketingFacts(db as never, { from: SEED_FROM, to: SEED_TO });
  const rows = generate.buildMarketingRows(facts);
  const files = await write.marketingFiles(rows);
  await rm(OUT, { recursive: true, force: true });
  for (const file of files) {
    const path = join(OUT, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.bytes);
  }
  console.log(`Read ${facts.quotes.length} quotes and ${facts.policies.length} policies.`);
  console.log(`Wrote ${files.length} files into ${OUT}/:`);
  for (const [dataset, list] of Object.entries(rows))
    console.log(`  ${dataset} ${list.length} rows`);
} catch (error) {
  code = 1;
  console.error(failureLine(error));
} finally {
  await end?.().catch(() => {});
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
