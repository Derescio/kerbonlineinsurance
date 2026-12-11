import { describe, expect, it } from "vite-plus/test";

import { auditKeysSourceProblem } from "./audit-keys-source.ts";

// make-admin, reset-two-factor and jobs write audit rows. On 11 Dec 2026 make-admin ran against
// prod with DATABASE_URL set in the shell but the audit keys read from .env.local (dev's), and
// signed prod's row 4 with the wrong key (src/server/audit/known-breaks.ts).

describe("auditKeysSourceProblem", () => {
  it("is fine when nothing is set in the shell (everything comes from .env.local, dev)", () => {
    expect(auditKeysSourceProblem({})).toBeNull();
  });

  it("is fine when the URL and both audit settings are all set in the shell", () => {
    expect(
      auditKeysSourceProblem({
        DATABASE_URL: "postgres://x",
        AUDIT_HMAC_KEYS: "v1:abc",
        AUDIT_HMAC_ACTIVE_VERSION: "v1",
      }),
    ).toBeNull();
  });

  it("refuses a shell URL with audit keys left to .env.local, naming what's missing", () => {
    expect(auditKeysSourceProblem({ DATABASE_URL: "postgres://x" })).toBe(
      "DATABASE_URL is set in the shell, but AUDIT_HMAC_KEYS and AUDIT_HMAC_ACTIVE_VERSION aren't, so .env.local's (dev's) would sign this database's audit rows. Set them in the shell too, with this database's values.",
    );
    expect(
      auditKeysSourceProblem({ DATABASE_URL: "postgres://x", AUDIT_HMAC_KEYS: "v1:abc" }),
    ).toMatch(/but AUDIT_HMAC_ACTIVE_VERSION isn't/);
  });

  // The same mistake with the prod URL pasted into .env.local: the file's keys are dev's
  it("refuses keys from .env.local for a database that isn't dev's", () => {
    const env = {
      DATABASE_URL: "postgres://u:p@ep-prod-123-pooler.eu.neon.tech/db",
      SEED_DATABASE_HOST: "ep-dev-456.eu.neon.tech",
    };
    expect(auditKeysSourceProblem({}, env)).toBe(
      "DATABASE_URL points at ep-prod-123-pooler.eu.neon.tech, not dev (SEED_DATABASE_HOST), but the audit keys come from .env.local, which are dev's. Keep .env.local on dev, and set DATABASE_URL, AUDIT_HMAC_KEYS and AUDIT_HMAC_ACTIVE_VERSION in the shell for any other database.",
    );
  });

  it("accepts keys from .env.local for dev, pooled or direct", () => {
    for (const host of ["ep-dev-456-pooler.eu.neon.tech", "ep-dev-456.eu.neon.tech"]) {
      expect(
        auditKeysSourceProblem(
          {},
          {
            DATABASE_URL: `postgres://u:p@${host}/db`,
            SEED_DATABASE_HOST: "ep-dev-456.eu.neon.tech",
          },
        ),
      ).toBeNull();
    }
  });

  it("treats an empty shell value as not set", () => {
    expect(
      auditKeysSourceProblem({
        DATABASE_URL: "postgres://x",
        AUDIT_HMAC_KEYS: " ",
        AUDIT_HMAC_ACTIVE_VERSION: "v1",
      }),
    ).toMatch(/but AUDIT_HMAC_KEYS isn't/);
  });
});
