import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import * as client from "#/server/db/client";
import { auditLog, kerbieSettings } from "#/server/db/schema";
import { env } from "#/test/auth";
import { getOwnerDb, truncateAll } from "#/test/db";

import {
  KERBIE_SETTINGS_CACHE_MS,
  getKerbieSettings,
  isKerbieEnabled,
  resetKerbieSettingsCacheForTests,
  setKerbieDailyCap,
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

// The global daily spend cap (7.3, decision 5a): a runtime setting beside the switch, same cache
describe("the global daily cap", () => {
  it("defaults to $5 a day", async () => {
    expect(await getKerbieSettings(T0)).toEqual({ enabled: true, dailyCapMicros: 5_000_000 });
  });

  it("setKerbieDailyCap writes the row and a kerbie.cap_changed audit row with before and after", async () => {
    expect(await setKerbieDailyCap(10_000_000, "test")).toEqual({
      before: 5_000_000,
      after: 10_000_000,
    });
    const [row] = await getOwnerDb().select().from(kerbieSettings);
    expect(row!.dailyCapMicros).toBe(10_000_000);
    const audits = await getOwnerDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "kerbie.cap_changed"));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.changes).toMatchObject({
      dailyCapMicros: { before: 5_000_000, after: 10_000_000 },
    });
  });

  it("refuses a cap that isn't a positive whole number of micro-dollars", async () => {
    await expect(setKerbieDailyCap(0, "test")).rejects.toThrow();
    await expect(setKerbieDailyCap(1.5, "test")).rejects.toThrow();
  });

  it("a raised cap reopens after the cache", async () => {
    expect((await getKerbieSettings(T0)).dailyCapMicros).toBe(5_000_000);
    await setKerbieDailyCap(8_000_000, "test");
    expect((await getKerbieSettings(T0 + 29_000)).dailyCapMicros).toBe(5_000_000);
    expect((await getKerbieSettings(T0 + KERBIE_SETTINGS_CACHE_MS + 1_000)).dailyCapMicros).toBe(
      8_000_000,
    );
  });

  it("a failed read is off with cap 0 and isn't cached", async () => {
    vi.mocked(client.getDb).mockImplementationOnce(() => {
      throw new Error("database down");
    });
    expect(await getKerbieSettings(T0)).toEqual({ enabled: false, dailyCapMicros: 0 });
    expect(await getKerbieSettings(T0 + 1)).toEqual({ enabled: true, dailyCapMicros: 5_000_000 });
  });
});
