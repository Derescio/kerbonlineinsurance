import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import * as client from "#/server/db/client";
import { auditLog, kerbieSettings } from "#/server/db/schema";
import { env } from "#/test/auth";
import { getOwnerDb, truncateAll } from "#/test/db";

import {
  KERBIE_SETTINGS_CACHE_MS,
  isKerbieEnabled,
  resetKerbieSettingsCacheForTests,
  setKerbieEnabled,
} from "./kerbie-settings";

// The real client, with a spy so one test can make the read throw
vi.mock("#/server/db/client", async (original) => {
  const real = await original<typeof import("#/server/db/client")>();
  return { ...real, getDb: vi.fn(real.getDb) };
});

// The kill switch (7.2, decisions 12 to 14): one row, read with a 30-second cache, failing closed.

const T0 = Date.UTC(2026, 11, 14, 12, 0, 0);

afterAll(client.closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
  await getOwnerDb().insert(kerbieSettings).values({});
  resetKerbieSettingsCacheForTests();
});
afterEach(() => vi.unstubAllEnvs());

describe("the Kerbie kill switch", () => {
  it("the seeded row is on", async () => {
    expect(await isKerbieEnabled(T0)).toBe(true);
  });

  it("switching off is seen after the cache window and writes one audit row", async () => {
    expect(await isKerbieEnabled(T0)).toBe(true);
    await setKerbieEnabled(false, "test");

    expect(await isKerbieEnabled(T0 + 1_000)).toBe(true);
    expect(await isKerbieEnabled(T0 + KERBIE_SETTINGS_CACHE_MS + 1)).toBe(false);

    const rows = await getOwnerDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "kerbie.switched"));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.changes).toMatchObject({ enabled: false });
  });

  it("a missing row reads as off", async () => {
    await getOwnerDb().delete(kerbieSettings);
    expect(await isKerbieEnabled(T0)).toBe(false);
  });

  it("a failed read is off and isn't cached", async () => {
    vi.mocked(client.getDb).mockImplementationOnce(() => {
      throw new Error("database down");
    });
    expect(await isKerbieEnabled(T0)).toBe(false);
    expect(await isKerbieEnabled(T0 + 1)).toBe(true);
  });
});
