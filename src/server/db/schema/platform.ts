import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

import { users } from "./auth";
import { createdAt, oneOf, updatedAt } from "./columns";
import {
  aiUsageActors,
  aiUsageOutcomes,
  aiUsageTasks,
  jobStatuses,
  kerbieTopicActors,
  kerbieTopics as topicKeys,
} from "./values";

// Operational tables (plan/engineering.md sections 8, 10 and 11); their code comes in 4.5 and 4.11.
// The pipeline doesn't copy them.

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text().notNull(),
    requestHash: text().notNull(),
    // Set in the same transaction as the write; never committed null
    response: jsonb(),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] }), index().on(t.expiresAt)],
);

// The app's sliding-window counter; Better Auth's limiter has its own table (auth_rate_limits)
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text().notNull(),
    windowStart: timestamp({ withTimezone: true }).notNull(),
    count: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.windowStart] }),
    check("rate_limits_count_check", sql`${t.count} >= 0`),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    type: text().notNull(),
    payload: jsonb().notNull(),
    status: text().notNull().default("queued"),
    attempts: integer().notNull().default(0),
    runAfter: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastError: text(),
    idempotencyKey: text().notNull().unique("jobs_idempotency_key_unique"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("jobs_status_check", oneOf(t.status, jobStatuses)),
    check("jobs_attempts_check", sql`${t.attempts} >= 0`),
    // The runner's lookup
    index().on(t.status, t.runAfter),
    index().on(t.createdAt),
  ],
);

// Postcodes postcodes.io has confirmed exist (5.2, call 15), so each is looked up once. Only found
// postcodes are stored: one added later is never stuck as "not found". kerb_app may read and add
// rows but not change or remove them (0019). No time is kept: with one, a row could be matched to
// the visitor's district-only quote.started event (5.1, call 11).
export const postcodeAreas = pgTable("postcode_areas", {
  // Normalised: "E8 3RL"
  postcode: text().primaryKey(),
  outcode: text().notNull(),
  adminDistrict: text(),
  region: text(),
  country: text().notNull(),
});

// Kerbie's kill switch (7.2, decision 12): one row, read with a 30-second cache. A missing row reads
// as off. Flipped by `vp run kerbie:switch -- on|off`, which writes a kerbie.switched audit row.
export const kerbieSettings = pgTable(
  "kerbie_settings",
  {
    id: boolean().primaryKey().default(true),
    enabled: boolean().notNull().default(true),
    // The global daily spend cap (7.3, decision 5a), US micro-dollars; set by `vp run kerbie:cap`
    dailyCapMicros: bigint({ mode: "number" }).notNull().default(5_000_000),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("kerbie_settings_one_row", sql`${t.id}`),
    check("kerbie_settings_daily_cap_check", sql`${t.dailyCapMicros} > 0`),
  ],
);

/** The London calendar day, from the database clock (7.3): when the quota and the caps reset */
const londonDay = () =>
  date({ mode: "string" })
    .notNull()
    .default(sql`((now() at time zone 'Europe/London'))::date`);

// One row per Kerbie turn that reached the model (7.3, decisions 1 and 2): tokens, cost and a few
// code-only signals. Never message text, an IP or an IP hash.
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    createdAt: createdAt(),
    day: londonDay(),
    // Null for guests, and after the account closes
    userId: text().references(() => users.id, { onDelete: "set null" }),
    actor: text().notNull(),
    task: text().notNull(),
    model: text().notNull(),
    inputTokens: integer().notNull(),
    cacheReadTokens: integer().notNull(),
    cacheWriteTokens: integer().notNull(),
    outputTokens: integer().notNull(),
    steps: smallint().notNull(),
    tools: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    ttftMs: integer(),
    latencyMs: integer().notNull(),
    costMicros: bigint({ mode: "number" }).notNull(),
    reservedMicros: bigint({ mode: "number" }).notNull(),
    outcome: text().notNull(),
    // The panel's route id, never a URL
    page: text(),
    dontKnow: boolean().notNull(),
    handoff: boolean().notNull(),
    // A step was answered by the role's fallback model (7.6, decision 8); `model` is the last step's
    fellBack: boolean().notNull().default(false),
  },
  (t) => [
    index("ai_usage_user_day_idx").on(t.userId, t.day),
    index("ai_usage_day_idx").on(t.day),
    check("ai_usage_actor_check", oneOf(t.actor, aiUsageActors)),
    check("ai_usage_task_check", oneOf(t.task, aiUsageTasks)),
    check("ai_usage_outcome_check", oneOf(t.outcome, aiUsageOutcomes)),
    check(
      "ai_usage_counts_check",
      sql`${t.inputTokens} >= 0 and ${t.cacheReadTokens} >= 0 and ${t.cacheWriteTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.steps} >= 0 and ${t.latencyMs} >= 0 and ${t.costMicros} >= 0 and ${t.reservedMicros} >= 0`,
    ),
  ],
);

// What each Kerbie question was about (7.4b, decision 6): one row per labelled turn, append-only
// and copied. Nothing links a row to a person: no user, no ai_usage id, no session, no IP, and
// never the question's text. Phase 9's promotions view counts them.
export const kerbieTopics = pgTable(
  "kerbie_topics",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    createdAt: createdAt(),
    day: londonDay(),
    actor: text().notNull(),
    topic: text().notNull(),
    answered: boolean().notNull(),
    handedOff: boolean().notNull(),
    // The panel's route id, never a URL
    page: text(),
  },
  (t) => [
    index("kerbie_topics_day_topic_idx").on(t.day, t.topic),
    check("kerbie_topics_actor_check", oneOf(t.actor, kerbieTopicActors)),
    check("kerbie_topics_topic_check", oneOf(t.topic, topicKeys)),
  ],
);

// The spend ledger (7.3, decisions 6 to 9): one row per subject (`global`, `user:<id>` or
// `ip:<keyed hash>`) per London day. A turn reserves its worst case here before the model and
// settles to the real cost after the stream; `turns` is the message quota, counted at reserve.
export const aiSpend = pgTable(
  "ai_spend",
  {
    scope: text().notNull(),
    day: londonDay(),
    reservedMicros: bigint({ mode: "number" }).notNull().default(0),
    spentMicros: bigint({ mode: "number" }).notNull().default(0),
    turns: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.day] }),
    check(
      "ai_spend_counts_check",
      sql`${t.reservedMicros} >= 0 and ${t.spentMicros} >= 0 and ${t.turns} >= 0`,
    ),
  ],
);
