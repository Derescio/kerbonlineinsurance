import { existsSync } from "node:fs";

import { createServer, createServerModuleRunner } from "vite-plus";

import { AuditKeyError, parseKeys } from "../src/server/audit/chain.ts";
import { auditKeysSourceProblem } from "./audit-keys-source.ts";
import { databaseHost } from "./database-host.ts";
import { failureLine } from "./reset-two-factor-core.ts";

// The jobs crons, run by hand (4.11, spec call 14): Vercel Cron only calls Production.
//   vp run jobs:run                                   (the 6-hourly retry run)
//   vp run jobs:daily                                 (queue today's daily jobs, then run them)
//   NOW=2026-12-08T03:00:00Z vp run jobs:daily        (a run "later": due closures, stale uploads)
//   SEND_EMAILS=1 vp run jobs:run                     (send email jobs through Resend too)
// It runs the app's own runner, loaded through Vite's module runner so the `#/` imports resolve.
// Without SEND_EMAILS=1 email jobs are left queued, never sent or marked done: the dev database
// is full of seeded addresses, and a waiting email (a staging sign-up's, say) must not be lost.
// Prints the database host and counts, never an email or a key.

// Locally the URL comes from .env.local (Neon `dev`), as in drizzle.config.ts. A DATABASE_URL already
// set in the shell wins (loadEnvFile never overrides), so `prod` is an explicit choice.
// What the shell set, before .env.local fills the gaps: a shell DATABASE_URL needs shell audit keys
const shellEnv = { ...process.env };
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const keysProblem = auditKeysSourceProblem(shellEnv, process.env);
if (keysProblem) {
  console.error(keysProblem);
  process.exit(1);
}

const mode = process.argv[2];
if (mode !== "run" && mode !== "daily") {
  console.error("Usage: node scripts/jobs.ts run|daily");
  process.exit(1);
}

// Closures write audit rows
try {
  parseKeys(process.env.AUDIT_HMAC_KEYS, process.env.AUDIT_HMAC_ACTIVE_VERSION);
} catch (error) {
  if (!(error instanceof AuditKeyError)) throw error;
  console.error(
    `Audit keys are not set or invalid (${error.reason}): see .env.example, "Audit (4.5b)".`,
  );
  process.exit(1);
}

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

const now = process.env.NOW ? new Date(process.env.NOW) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error("NOW is not a valid ISO date, e.g. NOW=2026-12-08T03:00:00Z.");
  process.exit(1);
}
const sendEmails = process.env.SEND_EMAILS === "1";

console.log(`Database: ${host}`);
console.log(`Bucket: ${process.env.R2_BUCKET?.trim() || "(R2_BUCKET is not set)"}`);
console.log(`Now: ${now.toISOString()}`);
console.log(
  `Emails: ${sendEmails ? "sent through Resend" : "left queued (SEND_EMAILS=1 sends them)"}`,
);

// One module runner, so the jobs and closeDb share the app's single pool
const server = await createServer({
  configFile: false,
  appType: "custom",
  logLevel: "error",
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });

let code = 0;
let closeDb: (() => Promise<void>) | undefined;
try {
  const client = await runner.import<typeof import("../src/server/db/client.ts")>(
    "/src/server/db/client.ts",
  );
  const jobs = await runner.import<typeof import("../src/server/jobs/runner.ts")>(
    "/src/server/jobs/runner.ts",
  );
  const daily = await runner.import<typeof import("../src/server/jobs/daily.ts")>(
    "/src/server/jobs/daily.ts",
  );
  const rows = await runner.import<typeof import("../src/server/data/job-rows.ts")>(
    "/src/server/data/job-rows.ts",
  );
  closeDb = client.closeDb;
  const db = client.getDb();

  const deferred: Promise<unknown>[] = [];
  const defer = (work: Promise<unknown>) => void deferred.push(work);
  const deps = sendEmails
    ? {
        ...(
          await runner.import<typeof import("../src/server/jobs/deps.ts")>(
            "/src/server/jobs/deps.ts",
          )
        ).jobDeps(),
        defer,
      }
    : {
        sendEmail: async () => {
          throw new Error("Emails are held in this run");
        },
        defer,
        holdEmails: true,
      };

  if (mode === "daily") console.log(`Queued ${await daily.queueDailyJobs(db, now)} daily jobs.`);
  const result = await jobs.runDueJobs(db, deps, now);
  // The emails closures queued run straight after them, as they would after a request
  while (deferred.length > 0) await Promise.all(deferred.splice(0));

  console.log(
    `Ran ${result.ran}: done ${result.done}, failed ${result.failed}, dead ${result.dead}. Emails waiting: ${await rows.countWaitingEmails(db)}.`,
  );
  if (result.failed + result.dead > 0) code = 1;
} catch (error) {
  code = 1;
  // Name and SQLSTATE only: a message can carry row data
  console.error(failureLine(error));
} finally {
  await closeDb?.().catch(() => {});
  await runner.close().catch(() => {});
  await server.close().catch(() => {});
}
process.exit(code);
