import { and, eq, sql } from "drizzle-orm";

import { rejected } from "#/lib/validation";
import { getDb } from "#/server/db/client";
import type { Db } from "#/server/db/client";
import { aiSpend, aiUsage, kerbieTopics } from "#/server/db/schema";
import type {
  KerbieTopic,
  aiUsageActors,
  aiUsageOutcomes,
  aiUsageTasks,
} from "#/server/db/schema/values";
import { withTx } from "#/server/db/tx";
import type { Tx } from "#/server/db/tx";

// Kerbie's spend ledger (7.3, decisions 5 to 9). Before the model, one transaction reserves the
// turn's worst case on the subject's row and then the global row, each only if it fits under its
// cap (and the subject's quota), so concurrent requests at the cap can't both pass: the row lock
// on the conflicting upsert serialises them. Always subject then global, so two turns can't
// deadlock. After the stream, one transaction writes the ai_usage row and moves the reservation to
// spent. The day is the London calendar day from the database clock.

const GLOBAL = "global";
const LONDON_TODAY = sql`((now() at time zone 'Europe/London'))::date`;

export type ReserveResult =
  | { ok: true; reservedMicros: number; day: string }
  | { ok: false; refusal: "daily_limit" | "unavailable" };

export interface ReserveInput {
  /** From rateLimitSubject: `user:<id>` or `ip:<keyed hash>` */
  subject: string;
  amountMicros: number;
  personalCapMicros: number;
  globalCapMicros: number;
  messagesPerDay: number;
}

/** Adds `amount` to one row if it fits under `cap` (and `turns < quota`); the London day, or null */
async function claim(
  tx: Tx,
  scope: string,
  amount: number,
  cap: number,
  quota: number | null,
): Promise<string | null> {
  const underQuota = quota === null ? sql`true` : sql`ai_spend.turns < ${quota}`;
  // The select's where keeps a fresh day's insert under the cap too
  const result = await tx.execute<{ day: string }>(sql`
    insert into ai_spend (scope, reserved_micros, turns)
    select ${scope}, ${amount}::bigint, 1 where ${amount}::bigint <= ${cap}::bigint
    on conflict (scope, day) do update
      set reserved_micros = ai_spend.reserved_micros + excluded.reserved_micros,
          turns = ai_spend.turns + 1
      where ai_spend.reserved_micros + ai_spend.spent_micros + excluded.reserved_micros <= ${cap}::bigint
        and ${underQuota}
    returning day::text as day
  `);
  return result.rows[0]?.day ?? null;
}

export async function reserveTurn(input: ReserveInput, db: Db = getDb()): Promise<ReserveResult> {
  const result = await withTx(db, async (tx) => {
    const day = await claim(
      tx,
      input.subject,
      input.amountMicros,
      input.personalCapMicros,
      input.messagesPerDay,
    );
    if (!day) return rejected("daily_limit");
    if (!(await claim(tx, GLOBAL, input.amountMicros, input.globalCapMicros, null))) {
      // Rolls the subject's claim back with it
      return rejected("unavailable");
    }
    return day;
  });
  if (typeof result === "string") {
    return { ok: true, reservedMicros: input.amountMicros, day: result };
  }
  return {
    ok: false,
    refusal: result.error.message === "unavailable" ? "unavailable" : "daily_limit",
  };
}

/** One ai_usage row (decision 1): counts and ids only, never message text */
export interface TurnUsage {
  userId: string | null;
  actor: (typeof aiUsageActors)[number];
  model: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  steps: number;
  tools: string[];
  ttftMs: number | null;
  latencyMs: number;
  costMicros: number;
  reservedMicros: number;
  outcome: (typeof aiUsageOutcomes)[number];
  page: string | null;
  dontKnow: boolean;
  handoff: boolean;
  /** A step was answered by the role's fallback model (7.6, decision 8); unset is false */
  fellBack?: boolean;
  /** Haiku labelling the question is a `topic` row (7.4b, decision 7); a turn is `chat` */
  task?: (typeof aiUsageTasks)[number];
}

/** A turn's topic label and what labelling it cost (7.4b, decision 7) */
export interface TopicWrite {
  usage: TurnUsage;
  row: {
    actor: "guest" | "customer";
    topic: KerbieTopic;
    answered: boolean;
    handedOff: boolean;
    page: string | null;
  };
}

/**
 * The turn's one usage write (decision 9): the ai_usage row, and on the subject's and the global
 * rows the reservation becomes the real cost. Settles against the reservation's day, so a turn
 * that crosses midnight releases the rows it reserved on.
 */
export async function settleTurn(
  at: { subject: string; day: string },
  usage: TurnUsage,
  topic?: TopicWrite,
  db: Db = getDb(),
): Promise<void> {
  // The label and its cost go in the same transaction: one usage write per turn (7.4b)
  const spent = usage.costMicros + (topic?.usage.costMicros ?? 0);
  await withTx(db, async (tx) => {
    await tx.insert(aiUsage).values({ ...usage, task: "chat", day: at.day });
    if (topic) {
      await tx
        .insert(aiUsage)
        .values({ ...topic.usage, task: "topic", reservedMicros: 0, day: at.day });
      await tx.insert(kerbieTopics).values({ ...topic.row, day: at.day });
    }
    // Subject then global, one statement each: the same lock order as reserveTurn, or a settle and a
    // reserve for one subject deadlock (one `scope in (…)` update locks in index order, global first)
    for (const scope of [at.subject, GLOBAL]) {
      await tx
        .update(aiSpend)
        .set({
          reservedMicros: sql`greatest(0, ${aiSpend.reservedMicros} - ${usage.reservedMicros}::bigint)`,
          spentMicros: sql`${aiSpend.spentMicros} + ${spent}::bigint`,
        })
        .where(and(eq(aiSpend.scope, scope), eq(aiSpend.day, at.day)));
    }
  });
}

/** Today's global row, for `status` and `kerbie:cap` (decision 11) */
export async function globalSpendToday(
  db: Db = getDb(),
): Promise<{ spentMicros: number; reservedMicros: number }> {
  const [row] = await db
    .select({ spentMicros: aiSpend.spentMicros, reservedMicros: aiSpend.reservedMicros })
    .from(aiSpend)
    .where(and(eq(aiSpend.scope, GLOBAL), eq(aiSpend.day, LONDON_TODAY)));
  return row ?? { spentMicros: 0, reservedMicros: 0 };
}
