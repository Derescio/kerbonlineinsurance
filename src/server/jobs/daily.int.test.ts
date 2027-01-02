import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { recordSecurityEvent } from "#/server/auth/security-events";
import { deleteExpiredRows } from "#/server/data/job-rows";
import {
  accountClosures,
  customers,
  files,
  idempotencyKeys,
  importPulls,
  jobs,
  quotes,
  rateLimits,
  securityEvents,
  stripeEvents,
  users,
  aiSpend,
  aiUsage,
} from "#/server/db/schema";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env, sent } from "#/test/auth";
import { getOwnerDb, truncateAll } from "#/test/db";
import {
  makeCustomer,
  makeFile,
  makePolicy,
  makeQuote,
  makeStaff,
  makeUser,
} from "#/test/factories";

import { DAILY_JOBS, queueDailyJobs } from "./daily";
import { runDueJobs } from "./runner";
import type { JobDeps } from "./types";

// The daily jobs (4.11, spec calls 6 and 13): queued once per UTC day by the daily cron, then run
// in order by the same runner as every other job.

const DAY = 24 * 60 * 60_000;
const now = new Date("2026-11-09T03:00:00Z");

const pending: Promise<unknown>[] = [];
const deps: JobDeps = {
  sendEmail: async (message) => {
    sent.push(message);
  },
  defer: (work) => {
    pending.push(work);
  },
};
let store: MemoryObjectStore;

const allJobs = () => getDb().select().from(jobs).orderBy(jobs.id);

afterAll(closeDb);
beforeEach(async () => {
  // getActor reads the auth env, which this project doesn't set
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
  sent.length = 0;
  pending.length = 0;
  store = new MemoryObjectStore();
  setObjectStore(store);
});
afterEach(() => {
  setObjectStore(null);
  vi.unstubAllEnvs();
});

describe("queueDailyJobs", () => {
  it("queues the eight daily jobs once per day, in order", async () => {
    // 6.3d: the daily jobs run scheduled cancellations after lapsed cancellations; 6.3e renewals
    // right after them, so a policy cancelled today is out of the way first. 8.1b: the failure
    // digest last, so it counts the day's other failures
    expect(DAILY_JOBS).toEqual([
      "account.closures",
      "payments.lapsed_cancellations",
      "policies.scheduled_cancellations",
      "policies.renewals",
      "uploads.cleanup",
      "housekeeping.expired_rows",
      "audit.anchor",
      "ops.error_digest",
    ]);
    expect(await queueDailyJobs(getDb(), now)).toBe(8);
    expect(await queueDailyJobs(getDb(), new Date(now.getTime() + 60_000))).toBe(0);
    expect((await allJobs()).map((j) => [j.type, j.idempotencyKey])).toEqual(
      DAILY_JOBS.map((type) => [type, `${type}:2026-11-09`]),
    );
    expect(await queueDailyJobs(getDb(), new Date(now.getTime() + DAY))).toBe(8);
    expect(await allJobs()).toHaveLength(16);
  });
});

describe("a daily run", () => {
  /** A user whose 30-day closure window ended a day before `now`, with a policy on file */
  async function dueClosure() {
    const user = await makeUser();
    const customer = await makeCustomer({ userId: user.id });
    await makePolicy({ customerId: customer.id });
    const [closure] = await getDb()
      .insert(accountClosures)
      .values({
        userId: user.id,
        requestedAt: new Date(now.getTime() - 31 * DAY),
        closesAt: new Date(now.getTime() - DAY),
      })
      .returning();
    return closure!;
  }

  /** An upload never confirmed, 25 hours before `now` */
  async function staleUpload() {
    const file = await makeFile({ status: "pending" });
    await getOwnerDb()
      .update(files)
      .set({ createdAt: new Date(now.getTime() - 25 * 60 * 60_000) })
      .where(eq(files.id, file.id));
    store.put(file.objectKey, new Uint8Array([1]), file.mime);
    return file;
  }

  it("closes a due closure and purges a stale upload", async () => {
    const closure = await dueClosure();
    const file = await staleUpload();

    await queueDailyJobs(getDb(), now);
    await runDueJobs(getDb(), deps, now);
    await Promise.all(pending.splice(0));

    const daily = (await allJobs()).filter((j) => j.type !== "email.send");
    expect(daily.map((j) => [j.type, j.status])).toEqual(DAILY_JOBS.map((t) => [t, "done"]));
    const [after] = await getDb()
      .select()
      .from(accountClosures)
      .where(eq(accountClosures.id, closure.id));
    expect(after!.closedAt).not.toBeNull();
    expect(store.has(file.objectKey)).toBe(false);
    // The account-closed email went as its own job
    expect(sent.map((m) => m.subject)).toEqual(["Your Kerb account is closed"]);
  });

  it("changes nothing on a second run the same day", async () => {
    await dueClosure();
    await queueDailyJobs(getDb(), now);
    await runDueJobs(getDb(), deps, now);
    await Promise.all(pending.splice(0));
    const before = await allJobs();

    await queueDailyJobs(getDb(), now);
    expect(await runDueJobs(getDb(), deps, now)).toMatchObject({ ran: 0 });
    expect(await allJobs()).toEqual(before);
    expect(sent).toHaveLength(1);
  });

  it("leaves a cleanup that failed for some files failed, with a retry time", async () => {
    await staleUpload();
    store.failDeletes = true;
    await queueDailyJobs(getDb(), now);
    await runDueJobs(getDb(), deps, now);
    const [cleanup] = (await allJobs()).filter((j) => j.type === "uploads.cleanup");
    expect(cleanup).toMatchObject({ status: "failed", attempts: 1, lastError: "Error" });
    expect(cleanup!.runAfter).toEqual(new Date(now.getTime() + 6 * 60 * 60_000));
  });
});

describe("housekeeping.expired_rows", () => {
  it("deletes expired keys, old rate-limit windows and old finished jobs, and keeps the rest", async () => {
    const user = await makeUser();
    const key = (expiresAt: Date) => ({
      userId: user.id,
      key: randomUUID(),
      requestHash: "h",
      expiresAt,
    });
    await getDb()
      .insert(idempotencyKeys)
      .values([key(new Date(now.getTime() - 60_000)), key(new Date(now.getTime() + DAY))]);
    await getDb()
      .insert(rateLimits)
      .values([
        { key: "old", windowStart: new Date(now.getTime() - 2 * DAY), count: 1 },
        { key: "fresh", windowStart: new Date(now.getTime() - 60_000), count: 1 },
      ]);
    const job = (status: "done" | "dead", days: number) => ({
      type: "uploads.cleanup",
      payload: {},
      status,
      idempotencyKey: randomUUID(),
      updatedAt: new Date(now.getTime() - days * DAY),
    });
    await getDb()
      .insert(jobs)
      .values([job("done", 8), job("done", 6), job("dead", 31), job("dead", 29)]);

    await getDb().insert(jobs).values({
      type: "housekeeping.expired_rows",
      payload: {},
      idempotencyKey: "housekeeping",
      runAfter: now,
    });
    await runDueJobs(getDb(), deps, now);

    expect(
      await getDb()
        .select({ n: sql<number>`count(*)::int` })
        .from(idempotencyKeys),
    ).toEqual([{ n: 1 }]);
    expect((await getDb().select().from(rateLimits)).map((r) => r.key)).toEqual(["fresh"]);
    const left = (await allJobs()).filter((j) => j.type === "uploads.cleanup");
    expect(left.map((j) => j.status).sort()).toEqual(["dead", "done"]);
  });

  it("deletes Stripe event ids after 30 days and keeps newer ones (5.6b, decision 13)", async () => {
    await getDb()
      .insert(stripeEvents)
      .values([
        {
          eventId: "evt_old",
          type: "invoice.paid",
          receivedAt: new Date(now.getTime() - 31 * DAY),
        },
        {
          eventId: "evt_new",
          type: "invoice.paid",
          receivedAt: new Date(now.getTime() - 29 * DAY),
        },
      ]);
    expect(await deleteExpiredRows(getDb(), now)).toMatchObject({ stripeEvents: 1 });
    expect((await getDb().select().from(stripeEvents)).map((e) => e.eventId)).toEqual(["evt_new"]);
  });

  // 7.3, decision 13
  it("deletes ai_spend after 7 days and ai_usage after 13 months, and keeps newer rows", async () => {
    const turn = {
      actor: "guest",
      task: "chat",
      model: "claude-sonnet-5-5",
      inputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 1,
      steps: 1,
      latencyMs: 1,
      costMicros: 10,
      reservedMicros: 10,
      outcome: "ok",
      dontKnow: false,
      handoff: false,
    } as const;
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const isoDay = (date: Date) => date.toISOString().slice(0, 10);
    await getOwnerDb()
      .insert(aiUsage)
      .values([
        { ...turn, createdAt: ago(400), outputTokens: 400 },
        { ...turn, createdAt: ago(380), outputTokens: 380 },
      ]);
    await getOwnerDb()
      .insert(aiSpend)
      .values([
        { scope: "global", day: isoDay(ago(8)), turns: 8 },
        { scope: "global", day: isoDay(ago(6)), turns: 6 },
      ]);
    expect(await deleteExpiredRows(getDb(), now)).toMatchObject({ aiUsage: 1, aiSpend: 1 });
    expect((await getOwnerDb().select().from(aiUsage)).map((r) => r.outputTokens)).toEqual([380]);
    expect((await getOwnerDb().select().from(aiSpend)).map((r) => r.turns)).toEqual([6]);
  });

  it("deletes import endpoint pulls after 90 days and keeps newer ones (6.13, decision 17)", async () => {
    await getDb()
      .insert(importPulls)
      .values([
        {
          route: "withdrawals",
          rowCount: 0,
          status: 200,
          createdAt: new Date(now.getTime() - 91 * DAY),
        },
        {
          route: "withdrawals",
          rowCount: 7,
          status: 200,
          createdAt: new Date(now.getTime() - 89 * DAY),
        },
      ]);
    expect(await deleteExpiredRows(getDb(), now)).toMatchObject({ importPulls: 1 });
    expect((await getDb().select().from(importPulls)).map((p) => p.rowCount)).toEqual([7]);
  });

  it("deletes accounts never confirmed after 7 days, with their quotes, and keeps the rest (5.6, decision 1)", async () => {
    const aged = (days: number, emailVerified = false) =>
      makeUser({ emailVerified, createdAt: new Date(now.getTime() - days * DAY) });
    const stale = await aged(8);
    const { quote } = await makeQuote({
      customerId: (await makeCustomer({ userId: stale.id })).id,
    });
    // As a real sign-up leaves it: the append-only sign_up event goes with its user by cascade
    await recordSecurityEvent(getDb(), env.BETTER_AUTH_SECRET, {
      type: "sign_up",
      userId: stale.id,
    });
    expect(await getDb().select().from(securityEvents)).toHaveLength(1);
    const recent = await aged(6);
    const confirmed = await aged(30, true);
    const staff = await aged(30);
    await makeStaff({ userId: staff.id });

    expect(await deleteExpiredRows(getDb(), now)).toMatchObject({ unconfirmedUsers: 1 });

    const ids = (await getDb().select({ id: users.id }).from(users)).map((u) => u.id).sort();
    expect(ids).toEqual([recent.id, confirmed.id, staff.id].sort());
    expect(await getDb().select().from(customers)).toHaveLength(0);
    expect(await getDb().select().from(securityEvents)).toHaveLength(0);
    expect(await getDb().select().from(quotes).where(eq(quotes.id, quote.id))).toHaveLength(0);
  });

  it("keeps a closed account, unconfirmed with a policy, and the job still finishes", async () => {
    // Closing an account sets it unconfirmed (4.7); its closure and policy rows RESTRICT a delete.
    // Older than 7 days, as any closed account is: the 30-day window ended yesterday
    const closed = await makeUser({ createdAt: new Date(now.getTime() - 40 * DAY) });
    const customer = await makeCustomer({ userId: closed.id });
    await makePolicy({ customerId: customer.id });
    await getDb()
      .insert(accountClosures)
      .values({
        userId: closed.id,
        requestedAt: new Date(now.getTime() - 31 * DAY),
        closesAt: new Date(now.getTime() - DAY),
        closedAt: new Date(now.getTime() - DAY),
      });
    await getDb().insert(jobs).values({
      type: "housekeeping.expired_rows",
      payload: {},
      idempotencyKey: "housekeeping",
      runAfter: now,
    });

    await runDueJobs(getDb(), deps, now);

    const [job] = (await allJobs()).filter((j) => j.type === "housekeeping.expired_rows");
    expect(job).toMatchObject({ status: "done", attempts: 1 });
    expect(await getDb().select().from(users).where(eq(users.id, closed.id))).toHaveLength(1);
    expect(await getDb().select().from(customers)).toHaveLength(1);
  });
});
