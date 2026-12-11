// A script that writes audit rows must sign them with the keys of the database it writes to
// (src/server/audit/known-breaks.ts, 11 Dec 2026). Locally everything comes from .env.local (dev).
// Pointing DATABASE_URL at another database in the shell is the explicit choice the scripts allow,
// and then the audit keys must come from the shell too: loadEnvFile never overrides a shell value,
// so a key left unset would quietly be dev's. Pass the environment as it was before loadEnvFile.

type Shell = Record<string, string | undefined>;

const KEYS = ["AUDIT_HMAC_KEYS", "AUDIT_HMAC_ACTIVE_VERSION"] as const;
const isSet = (value: string | undefined) => value !== undefined && value.trim() !== "";

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host : null;
  } catch {
    return null;
  }
};
/** Neon's pooled host is the direct one with -pooler on its first label */
const direct = (host: string) => host.replace(/^([^.]+)-pooler\./, "$1.");

/**
 * A message naming what to set, or null when the sources agree. `shell` is the environment before
 * loadEnvFile, `env` after it. Prints a host at most, never a value.
 */
export function auditKeysSourceProblem(shell: Shell, env: Shell = shell): string | null {
  const keysFromShell = KEYS.every((key) => isSet(shell[key]));
  // .env.local's keys are dev's: they may only sign for dev's host
  const host = hostOf(env.DATABASE_URL);
  const devHost = env.SEED_DATABASE_HOST?.trim();
  if (!keysFromShell && host && devHost && direct(host) !== direct(devHost)) {
    return `DATABASE_URL points at ${host}, not dev (SEED_DATABASE_HOST), but the audit keys come from .env.local, which are dev's. Keep .env.local on dev, and set DATABASE_URL, AUDIT_HMAC_KEYS and AUDIT_HMAC_ACTIVE_VERSION in the shell for any other database.`;
  }
  if (!isSet(shell.DATABASE_URL)) return null;
  const missing = KEYS.filter((key) => !isSet(shell[key]));
  if (missing.length === 0) return null;
  const names = missing.join(" and ");
  return `DATABASE_URL is set in the shell, but ${names} ${missing.length === 1 ? "isn't" : "aren't"}, so .env.local's (dev's) would sign this database's audit rows. Set ${missing.length === 1 ? "it" : "them"} in the shell too, with this database's values.`;
}
