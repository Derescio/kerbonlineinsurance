import { describe, expect, it } from "vite-plus/test";

import {
  AuditConfigError,
  CronConfigError,
  getAuditEnv,
  getCronSecret,
  getPipelineKeyHashes,
  getR2Env,
  R2ConfigError,
} from "#/server/env";

const key = Buffer.alloc(32, 7).toString("base64");

describe("getAuditEnv", () => {
  it("returns the parsed keys and the active version", () => {
    const keys = getAuditEnv({ AUDIT_HMAC_KEYS: `v1:${key}`, AUDIT_HMAC_ACTIVE_VERSION: "v1" });
    expect(keys.activeVersion).toBe("v1");
    expect(keys.keys.get("v1")).toHaveLength(32);
  });

  it("throws a message that names the setting group when the keys are missing", () => {
    expect(() => getAuditEnv({})).toThrow(/Audit \(4\.5b\).*missing/);
  });

  it("throws the named AuditConfigError", () => {
    expect(() => getAuditEnv({})).toThrow(AuditConfigError);
    try {
      getAuditEnv({});
    } catch (e) {
      expect((e as Error).name).toBe("AuditConfigError");
    }
  });

  it("sees a changed active version after a valid call, so the cache doesn't hide it", () => {
    const source: Record<string, string | undefined> = {
      AUDIT_HMAC_KEYS: `v1:${key}`,
      AUDIT_HMAC_ACTIVE_VERSION: "v1",
    };
    getAuditEnv(source);
    source.AUDIT_HMAC_ACTIVE_VERSION = "v2";
    expect(() => getAuditEnv(source)).toThrow(/Audit \(4\.5b\)/);
  });

  it("never puts the key in the message", () => {
    const source = { AUDIT_HMAC_KEYS: `v1:${key.slice(0, 20)}`, AUDIT_HMAC_ACTIVE_VERSION: "v1" };
    expect(() => getAuditEnv(source)).toThrow(/Audit \(4\.5b\)/);
    try {
      getAuditEnv(source);
    } catch (e) {
      expect((e as Error).message).not.toContain(key.slice(0, 20));
    }
  });
});

describe("getCronSecret", () => {
  it("returns the trimmed secret", () => {
    expect(getCronSecret({ CRON_SECRET: " s3cret \t" })).toBe("s3cret");
  });

  it("throws CronConfigError when it's missing or blank, without a value in the message", () => {
    expect(() => getCronSecret({})).toThrow(CronConfigError);
    expect(() => getCronSecret({ CRON_SECRET: "  " })).toThrow(/CRON_SECRET is not set/);
  });
});

describe("getR2Env", () => {
  const valid = {
    R2_ACCOUNT_ID: "a".repeat(32),
    R2_ACCESS_KEY_ID: "access-key-id",
    R2_SECRET_ACCESS_KEY: "secret-access-key-value",
    R2_BUCKET: "kerb-dev",
  };

  it("returns the trimmed values", () => {
    expect(getR2Env({ ...valid, R2_BUCKET: " kerb-dev\t" })).toEqual(valid);
  });

  it("names every missing variable and the .env.example section", () => {
    expect(() => getR2Env({})).toThrow(R2ConfigError);
    expect(() => getR2Env({})).toThrow(/R2_ACCOUNT_ID is not set.*R2_BUCKET is not set/);
    expect(() => getR2Env({})).toThrow(/Uploads \(4\.10\)/);
  });

  it("refuses an account id that isn't 32 hex characters, without echoing values", () => {
    let message = "";
    try {
      getR2Env({ ...valid, R2_ACCOUNT_ID: "not-an-account", R2_BUCKET: "" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/R2_ACCOUNT_ID is not 32 hex characters/);
    expect(message).not.toContain("not-an-account");
    expect(message).not.toContain(valid.R2_SECRET_ACCESS_KEY);
  });
});

describe("getPipelineKeyHashes", () => {
  const a = "a".repeat(64);
  const b = "b".repeat(64);

  it("trims and lower-cases the hashes", () => {
    expect(
      getPipelineKeyHashes({ IMPORTS_PIPELINE_KEY_HASHES: ` ${a.toUpperCase()} \n, ${b}\n` }),
    ).toEqual([a, b]);
  });

  it("drops a malformed entry", () => {
    expect(getPipelineKeyHashes({ IMPORTS_PIPELINE_KEY_HASHES: `${a},not-a-hash,,abc` })).toEqual([
      a,
    ]);
  });

  it("gives [] when unset or empty", () => {
    expect(getPipelineKeyHashes({})).toEqual([]);
    expect(getPipelineKeyHashes({ IMPORTS_PIPELINE_KEY_HASHES: " " })).toEqual([]);
  });
});
