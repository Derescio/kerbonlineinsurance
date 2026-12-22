import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { aiSpend, aiUsage, kerbieTopics } from "#/server/db/schema";
import { env } from "#/test/auth";
import { getOwnerDb, truncateAll } from "#/test/db";

import { globalSpendToday, reserveTurn, settleTurn } from "./ai-spend";
import type { TopicWrite, TurnUsage } from "./ai-spend";

// The spend ledger (7.3, decisions 5 to 9): reserve the worst case atomically before the model,
// settle to the real cost after the stream, in one transaction each. Real Postgres, as kerb_app.

const SUBJECT = "user:user-1";
const LIMITS = { personalCapMicros: 250_000, globalCapMicros: 5_000_000, messagesPerDay: 50 };
const WORST = 18_750;

const reserve = (extra: Partial<Parameters<typeof reserveTurn>[0]> = {}) =>
  reserveTurn({ subject: SUBJECT, amountMicros: WORST, ...LIMITS, ...extra });

const usage = (extra: Partial<TurnUsage> = {}): TurnUsage => ({
  userId: null,
  actor: "guest",
  model: "claude-sonnet-5-5",
  inputTokens: 40,
  cacheReadTokens: 2_800,
  cacheWriteTokens: 0,
  outputTokens: 150,
  steps: 1,
  tools: [],
  ttftMs: 400,
  latencyMs: 1_800,
  costMicros: 1_860,
  reservedMicros: WORST,
  outcome: "ok",
  page: "/_site/",
  dontKnow: false,
  handoff: false,
  ...extra,
});

async function spendRow(scope: string) {
  const [row] = await getOwnerDb().select().from(aiSpend).where(eq(aiSpend.scope, scope));
  return row;
}

async function seedSpend(scope: string, values: { spentMicros?: number; turns?: number }) {
  await getOwnerDb()
    .insert(aiSpend)
    .values({ scope, ...values });
}

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
});
afterEach(() => vi.unstubAllEnvs());

describe("reserveTurn and settleTurn", () => {
  it("reserve then settle: reserved back to 0, spent = cost, turns 1, one ai_usage row", async () => {
    const reserved = await reserve();
    expect(reserved).toMatchObject({ ok: true, reservedMicros: WORST });
    expect(await spendRow(SUBJECT)).toMatchObject({ reservedMicros: WORST, turns: 1 });
    expect(await spendRow("global")).toMatchObject({ reservedMicros: WORST, turns: 1 });
    if (!reserved.ok) throw new Error("refused");

    await settleTurn({ subject: SUBJECT, day: reserved.day }, usage());

    for (const scope of [SUBJECT, "global"]) {
      expect(await spendRow(scope)).toMatchObject({
        reservedMicros: 0,
        spentMicros: 1_860,
        turns: 1,
      });
    }
    const rows = await getOwnerDb().select().from(aiUsage);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ costMicros: 1_860, reservedMicros: WORST, day: reserved.day });
  });

  it("the 51st turn is daily_limit", async () => {
    await seedSpend(SUBJECT, { turns: 50 });
    expect(await reserve()).toEqual({ ok: false, refusal: "daily_limit" });
    expect(await spendRow("global")).toBeUndefined();
  });

  it("personal cap: spent 240,000 + 18,750 is daily_limit and nothing changes", async () => {
    await seedSpend(SUBJECT, { spentMicros: 240_000, turns: 3 });
    expect(await reserve()).toEqual({ ok: false, refusal: "daily_limit" });
    expect(await spendRow(SUBJECT)).toMatchObject({
      reservedMicros: 0,
      spentMicros: 240_000,
      turns: 3,
    });
  });

  it("global cap is unavailable and the subject row is rolled back", async () => {
    await seedSpend("global", { spentMicros: 4_990_000 });
    expect(await reserve()).toEqual({ ok: false, refusal: "unavailable" });
    expect(await spendRow(SUBJECT)).toBeUndefined();
  });

  it("an amount above the cap on an empty day is refused", async () => {
    expect(await reserve({ amountMicros: 300_000 })).toEqual({
      ok: false,
      refusal: "daily_limit",
    });
    expect(await spendRow(SUBJECT)).toBeUndefined();
  });

  it("concurrent reserves at the cap: one wins", async () => {
    // Room for exactly one more worst case
    await seedSpend(SUBJECT, { spentMicros: 250_000 - WORST - 100 });
    const results = await Promise.all([reserve(), reserve()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, refusal: "daily_limit" }]);
    expect(await spendRow(SUBJECT)).toMatchObject({ reservedMicros: WORST, turns: 1 });
  });

  // Real contention (checkpoint review): many reserves at once, so transactions overlap
  const many = (n: number, extra: Partial<Parameters<typeof reserveTurn>[0]> = {}) =>
    Promise.all(Array.from({ length: n }, () => reserve(extra)));

  it("ten concurrent reserves with room for three: exactly three win", async () => {
    await seedSpend(SUBJECT, { spentMicros: 250_000 - 3 * WORST });
    const results = await many(10);
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(await spendRow(SUBJECT)).toMatchObject({ reservedMicros: 3 * WORST, turns: 3 });
  });

  it("a fresh-day race with room for one: exactly one wins", async () => {
    const results = await many(10, { personalCapMicros: WORST + 1 });
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await spendRow(SUBJECT)).toMatchObject({ reservedMicros: WORST, turns: 1 });
  });

  it("a quota race at 49 turns: exactly one wins", async () => {
    await seedSpend(SUBJECT, { turns: 49 });
    const results = await many(10);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await spendRow(SUBJECT)).toMatchObject({ turns: 50 });
  });

  it("a global-cap race across subjects: exactly two win and losers leave nothing", async () => {
    await seedSpend("global", { spentMicros: 5_000_000 - 2 * WORST });
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => reserve({ subject: `ip:${i}` })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.refusal === "unavailable")).toBe(
      true,
    );
    const subjects = await getOwnerDb().select().from(aiSpend);
    expect(subjects.filter((row) => row.scope !== "global")).toHaveLength(2);
  });

  it("settles and reserves for one subject at once without deadlocking", async () => {
    const day = (await reserve()) as { day: string };
    for (let i = 0; i < 5; i++) await reserve();
    // Six settles racing six more reserves on the same subject and global rows
    await Promise.all([
      ...Array.from({ length: 6 }, () => settleTurn({ subject: SUBJECT, day: day.day }, usage())),
      ...Array.from({ length: 6 }, () => reserve()),
    ]);
    expect(await spendRow(SUBJECT)).toMatchObject({ reservedMicros: 6 * WORST, turns: 12 });
  });

  it("guest and customer subjects get separate rows; one guest IP shares one", async () => {
    await reserve({ subject: "user:user-1" });
    await reserve({ subject: "ip:abc" });
    await reserve({ subject: "ip:abc" });
    expect(await spendRow("user:user-1")).toMatchObject({ turns: 1 });
    expect(await spendRow("ip:abc")).toMatchObject({ turns: 2 });
    expect(await spendRow("global")).toMatchObject({ turns: 3 });
  });

  it("settle uses the reserve's day", async () => {
    // A reservation made yesterday (London) settles against yesterday's rows
    await getOwnerDb().execute(
      sql`insert into ai_spend (scope, day, reserved_micros, turns) values
          (${SUBJECT}, '2026-12-14', ${WORST}, 1), ('global', '2026-12-14', ${WORST}, 1)`,
    );
    await settleTurn({ subject: SUBJECT, day: "2026-12-14" }, usage());
    const rows = await getOwnerDb().select().from(aiSpend);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ day: "2026-12-14", reservedMicros: 0, spentMicros: 1_860 });
    }
    const [logged] = await getOwnerDb().select().from(aiUsage);
    expect(logged!.day).toBe("2026-12-14");
  });

  it("globalSpendToday reads today's global row, or zeros", async () => {
    expect(await globalSpendToday()).toEqual({ spentMicros: 0, reservedMicros: 0 });
    await reserve();
    expect(await globalSpendToday()).toEqual({ spentMicros: 0, reservedMicros: WORST });
  });
});

// The turn's topic label in the same settle (7.4b, decision 7)
describe("settleTurn with a topic", () => {
  const topic = (extra: Partial<TopicWrite["row"]> = {}): TopicWrite => ({
    usage: usage({ model: "claude-haiku-5-5", costMicros: 50, reservedMicros: 0, ttftMs: null }),
    row: {
      actor: "guest",
      topic: "travel",
      answered: false,
      handedOff: true,
      page: "/_site/",
      ...extra,
    },
  });

  it("writes the chat and topic usage rows, the label, and both costs, in one go", async () => {
    const reserved = await reserve();
    if (!reserved.ok) throw new Error("refused");
    await settleTurn({ subject: SUBJECT, day: reserved.day }, usage(), topic());

    const rows = await getOwnerDb().select().from(aiUsage).orderBy(aiUsage.id);
    expect(rows.map((r) => r.task)).toEqual(["chat", "topic"]);
    expect(rows[1]).toMatchObject({ model: "claude-haiku-5-5", costMicros: 50, reservedMicros: 0 });
    const labels = await getOwnerDb().select().from(kerbieTopics);
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({
      topic: "travel",
      actor: "guest",
      answered: false,
      handedOff: true,
      day: reserved.day,
    });
    expect(Object.keys(labels[0]!)).not.toContain("userId");
    for (const scope of [SUBJECT, "global"]) {
      expect(await spendRow(scope)).toMatchObject({ reservedMicros: 0, spentMicros: 1_910 });
    }
  });

  it("leaves nothing written when the label can't be saved", async () => {
    const reserved = await reserve();
    if (!reserved.ok) throw new Error("refused");
    await expect(
      settleTurn(
        { subject: SUBJECT, day: reserved.day },
        usage(),
        topic({ topic: "nope" as never }),
      ),
    ).rejects.toThrow();
    expect(await getOwnerDb().select().from(aiUsage)).toEqual([]);
    expect(await spendRow(SUBJECT)).toMatchObject({ reservedMicros: WORST, spentMicros: 0 });
  });

  it("refuses a change to a saved label", async () => {
    await settleTurn({ subject: SUBJECT, day: "2026-12-14" }, usage(), topic());
    await expect(getDb().update(kerbieTopics).set({ topic: "other" })).rejects.toThrow();
  });
});
