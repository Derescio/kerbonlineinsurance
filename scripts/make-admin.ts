import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import pg from "pg";

import { AuditKeyError, parseKeys } from "../src/server/audit/chain.ts";
import { auditKeysSourceProblem } from "./audit-keys-source.ts";
import { databaseHost } from "./database-host.ts";
import { MakeAdminError, makeAdmin } from "./make-admin-core.ts";
import type { MakeAdminReason } from "./make-admin-core.ts";

// The first admin is made from the command line, never the UI (4.5):
//   pnpm auth:make-admin <email> --name "<display name>"
const messages: Record<MakeAdminReason, string> = {
  no_user: "No user with that email. They must sign up first.",
  unverified: "That user has not verified their email yet.",
  already_staff: "That user is already staff.",
  bad_name: 'A display name is required: --name "<display name>".',
};

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { name: { type: "string" } },
});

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

const email = positionals[0];
const url = process.env.DATABASE_URL;

if (!email) {
  console.error('Usage: auth:make-admin <email> --name "<display name>"');
  process.exit(1);
}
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

const client = new pg.Client({ connectionString: url });
let code = 0;
try {
  await client.connect();
  const { staffCode } = await makeAdmin(client, email, values.name ?? "", keys);
  console.log(`${email.trim().toLowerCase()} is now an admin (${staffCode})`);
} catch (error) {
  code = 1;
  if (error instanceof MakeAdminError) console.error(messages[error.reason]);
  else console.error(`Failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await client.end().catch(() => {});
}
process.exit(code);
