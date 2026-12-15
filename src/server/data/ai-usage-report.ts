import { sql } from "drizzle-orm";

import { getDb } from "#/server/db/client";
import type { Db } from "#/server/db/client";

// What `vp run kerbie:usage` prints (7.3, decision 14): per London day, from ai_usage only, so
// it's counts and ids, never text. Read-only; cost.md's "measure, don't guess" reads from here.

export interface UsageDay {
  day: string;
  turns: number;
  costMicros: number;
  avgCostMicros: number;
  p95CostMicros: number;
  /** Cached input read ÷ all input */
  cacheReadShare: number;
  ttftP50: number | null;
  ttftP95: number | null;
  outcomes: { ok: number; length: number; aborted: number; error: number };
  dontKnowRate: number;
  handoffRate: number;
  /** The 10 pages with the most turns that day */
  topPages: { page: string | null; turns: number; dontKnowRate: number }[];
}

interface DayRow extends Record<string, unknown> {
  day: string;
  turns: number;
  cost: string;
  p95: number;
  read: string;
  input: string;
  ttft_p50: number | null;
  ttft_p95: number | null;
  ok: number;
  length: number;
  aborted: number;
  error: number;
  dont_know: number;
  handoff: number;
}

interface PageRow extends Record<string, unknown> {
  day: string;
  page: string | null;
  turns: number;
  dont_know: number;
}

/** The last `days` London days, today included, newest first; days with no turns are left out */
export async function usageReport(days: number, db: Db = getDb()): Promise<UsageDay[]> {
  const since = sql`((now() at time zone 'Europe/London'))::date - ${days - 1}::int`;
  const [dayRows, pageRows] = await Promise.all([
    db.execute<DayRow>(sql`
      select day::text as day,
        count(*)::int as turns,
        sum(cost_micros)::text as cost,
        percentile_cont(0.95) within group (order by cost_micros)::float8 as p95,
        sum(cache_read_tokens)::text as read,
        sum(input_tokens + cache_read_tokens + cache_write_tokens)::text as input,
        percentile_cont(0.5) within group (order by ttft_ms)::float8 as ttft_p50,
        percentile_cont(0.95) within group (order by ttft_ms)::float8 as ttft_p95,
        count(*) filter (where outcome = 'ok')::int as ok,
        count(*) filter (where outcome = 'length')::int as length,
        count(*) filter (where outcome = 'aborted')::int as aborted,
        count(*) filter (where outcome = 'error')::int as error,
        count(*) filter (where dont_know)::int as dont_know,
        count(*) filter (where handoff)::int as handoff
      from ai_usage where day >= ${since}
      group by day order by day desc
    `),
    db.execute<PageRow>(sql`
      select day::text as day, page, count(*)::int as turns,
        count(*) filter (where dont_know)::int as dont_know
      from ai_usage where day >= ${since}
      group by day, page order by day desc, turns desc, page
    `),
  ]);
  return dayRows.rows.map((row) => {
    const cost = Number(row.cost);
    const input = Number(row.input);
    return {
      day: row.day,
      turns: row.turns,
      costMicros: cost,
      avgCostMicros: Math.round(cost / row.turns),
      p95CostMicros: Math.round(row.p95),
      cacheReadShare: input > 0 ? Number(row.read) / input : 0,
      ttftP50: row.ttft_p50 === null ? null : Math.round(row.ttft_p50),
      ttftP95: row.ttft_p95 === null ? null : Math.round(row.ttft_p95),
      outcomes: { ok: row.ok, length: row.length, aborted: row.aborted, error: row.error },
      dontKnowRate: row.dont_know / row.turns,
      handoffRate: row.handoff / row.turns,
      topPages: pageRows.rows
        .filter((page) => page.day === row.day)
        .slice(0, 10)
        .map((page) => ({
          page: page.page,
          turns: page.turns,
          dontKnowRate: page.dont_know / page.turns,
        })),
    };
  });
}
