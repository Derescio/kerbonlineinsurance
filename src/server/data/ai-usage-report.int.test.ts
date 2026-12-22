import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { closeDb } from "#/server/db/client";
import { aiUsage, kerbieTopics } from "#/server/db/schema";
import { env } from "#/test/auth";
import { getOwnerDb, truncateAll } from "#/test/db";

import { topicReport, usageReport } from "./ai-usage-report";

// What `vp run kerbie:usage` prints (7.3, decision 14): per London day, from ai_usage only

const turn = {
  actor: "guest",
  task: "chat",
  model: "claude-sonnet-5-5",
  inputTokens: 100,
  cacheReadTokens: 2_700,
  cacheWriteTokens: 0,
  outputTokens: 150,
  steps: 1,
  latencyMs: 1_000,
  costMicros: 2_000,
  reservedMicros: 15_000,
  outcome: "ok",
  dontKnow: false,
  handoff: false,
  page: "/_site/",
  ttftMs: 400,
} as const;

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
});
afterEach(() => vi.unstubAllEnvs());

describe("usageReport", () => {
  it("sums each London day, with rates, percentiles and top pages", async () => {
    const today = await getOwnerDb().execute<{ d: string }>(
      sql`select ((now() at time zone 'Europe/London'))::date::text as d`,
    );
    const day = today.rows[0]!.d;
    await getOwnerDb()
      .insert(aiUsage)
      .values([
        { ...turn, day },
        { ...turn, day, costMicros: 4_000, ttftMs: 800, page: "/_site/reviews", dontKnow: true },
        { ...turn, day, outcome: "aborted", handoff: true, page: "/_site/reviews" },
        { ...turn, day, page: "/_site/reviews" },
        // Outside the window
        { ...turn, day: "2020-01-01" },
        // A label's call (7.4b): its cost, never a turn
        { ...turn, day, task: "topic", model: "claude-haiku-5-5", costMicros: 50, ttftMs: null },
      ]);

    const [report] = await usageReport(1);
    expect(report).toMatchObject({
      day,
      turns: 4,
      costMicros: 10_000,
      labellingMicros: 50,
      avgCostMicros: 2_500,
      outcomes: { ok: 3, length: 0, aborted: 1, error: 0 },
      dontKnowRate: 0.25,
      handoffRate: 0.25,
    });
    expect(report!.cacheReadShare).toBeCloseTo(2_700 / 2_800, 5);
    expect(report!.p95CostMicros).toBeGreaterThan(3_000);
    expect(report!.ttftP50).toBe(400);
    expect(report!.topPages[0]).toEqual({
      page: "/_site/reviews",
      turns: 3,
      dontKnowRate: 1 / 3,
    });
  });

  it("counts fallbacks per day (7.6, decision 8)", async () => {
    const today = await getOwnerDb().execute<{ d: string }>(
      sql`select ((now() at time zone 'Europe/London'))::date::text as d`,
    );
    const day = today.rows[0]!.d;
    await getOwnerDb()
      .insert(aiUsage)
      .values([
        { ...turn, day },
        { ...turn, day, fellBack: true, model: "claude-haiku-5-5" },
      ]);
    const [report] = await usageReport(1);
    expect(report!.fellBack).toBe(1);
  });

  it("an empty window is an empty list", async () => {
    expect(await usageReport(7)).toEqual([]);
  });
});

// The week's questions per topic (7.4b, decision 8)
describe("topicReport", () => {
  it("counts each topic with how often Kerbie answered and handed off, most asked first", async () => {
    await getOwnerDb()
      .insert(kerbieTopics)
      .values([
        { actor: "guest", topic: "travel", answered: false, handedOff: true },
        { actor: "guest", topic: "travel", answered: false, handedOff: false },
        { actor: "customer", topic: "excess", answered: true, handedOff: false },
        { actor: "guest", topic: "excess", answered: true, handedOff: false, day: "2020-01-01" },
      ]);
    expect(await topicReport(7)).toEqual([
      { topic: "travel", questions: 2, answeredRate: 0, handedOffRate: 0.5 },
      { topic: "excess", questions: 1, answeredRate: 1, handedOffRate: 0 },
    ]);
  });
});
