import { randomUUID } from "node:crypto";

import { runClosures } from "#/server/account/run-closures";
import { accountDb } from "#/server/data/account";
import { deleteExpiredRows, type Db } from "#/server/data/job-rows";
import { checkoutDb } from "#/server/data/checkout-rows";
import { uploadsDb } from "#/server/data/file-rows";
import { withTx } from "#/server/db/tx";
import { runLapsedCancellations } from "#/server/payments/lapse";
import { runScheduledCancellations } from "#/server/policy-changes/cancel";
import { runRenewals } from "#/server/renewals/run";
import { runUploadsCleanup } from "#/server/uploads/cleanup";
import { getObjectStore } from "#/server/uploads/store";

import { dayKey } from "./backoff";
import { enqueue } from "./enqueue";
import type { HandlerResult, JobDeps, JobRow, JobType } from "./types";

// The daily jobs (4.11, spec calls 6 and 13). The daily cron queues them, once per UTC day by
// their keys, and the runner takes them in this order: closures before the cleanup (a closure
// marks files for it), the anchor last (it records the day's final audit row). Every one is safe
// to run twice: each works from the rows as they are, and the anchor checks for today's first.
// 5.6b adds the cancellation of policies lapsed 30 days, before the anchor (it writes audit rows).
// 6.3d adds the customers' scheduled cancellations right after it, so a policy that lapsed out is
// cancelled by its own path first and its scheduled row withdrawn. 6.3e adds renewals right after
// that, so a policy cancelled today isn't offered or charged a renewal.

export const DAILY_JOBS = [
  "account.closures",
  "payments.lapsed_cancellations",
  "policies.scheduled_cancellations",
  "policies.renewals",
  "uploads.cleanup",
  "housekeeping.expired_rows",
  "audit.anchor",
] as const satisfies readonly JobType[];

/** Queues today's jobs; returns how many were new (0 when today's are already queued) */
export async function queueDailyJobs(db: Db, now: Date, asOf?: string): Promise<number> {
  return withTx(db, async (tx) => {
    let queued = 0;
    // One at a time, so the ids, and so the run order, follow DAILY_JOBS
    for (const type of DAILY_JOBS) {
      const id = await enqueue(tx, {
        type,
        // An asOf test day travels with the job, so a retry still runs on it (6.3e)
        payload: asOf ? { asOf } : {},
        // An asOf test run is never deduplicated, so a test day can be run again (6.3e); the jobs
        // are safe to run twice. A real day's run is once per day by its key.
        idempotencyKey: asOf
          ? `${type}:${dayKey(now)}:as-of:${randomUUID()}`
          : `${type}:${dayKey(now)}`,
        runAfter: now,
      });
      if (id !== null) queued++;
    }
    return queued;
  });
}

// Function declarations, as in email.ts: handlers.ts reads them through an import cycle

/** Throws when any closure failed, so the job is retried; the ones that went through are done */
export async function closuresHandler(
  _job: JobRow,
  { now, deps }: { now: Date; deps: JobDeps },
): Promise<HandlerResult> {
  const result = await runClosures(accountDb(), now, deps);
  if (result.failed > 0) throw new Error(`${result.failed} closures failed`);
}

/** Throws when any lapsed policy couldn't be cancelled, so the job is retried (5.6b) */
export async function lapsedCancellationsHandler(
  _job: JobRow,
  { now, deps }: { now: Date; deps: JobDeps },
): Promise<HandlerResult> {
  const result = await runLapsedCancellations(checkoutDb(), now, deps);
  if (result.failed > 0) throw new Error(`${result.failed} lapsed cancellations failed`);
}

/** Throws when any scheduled cancellation couldn't be applied, so the job is retried (6.3d) */
export async function scheduledCancellationsHandler(
  _job: JobRow,
  { now, deps }: { now: Date; deps: JobDeps },
): Promise<HandlerResult> {
  const result = await runScheduledCancellations(checkoutDb(), now, deps);
  if (result.failed > 0) throw new Error(`${result.failed} scheduled cancellations failed`);
}

/** Throws when any renewal couldn't be offered, charged or expired, so the job is retried (6.3e) */
export async function renewalsHandler(
  _job: JobRow,
  { now, deps }: { now: Date; deps: JobDeps },
): Promise<HandlerResult> {
  const result = await runRenewals(checkoutDb(), now, deps);
  if (result.failed > 0) throw new Error(`${result.failed} renewals failed`);
}

/** Throws when any file's objects couldn't be deleted, so the job is retried */
export async function cleanupHandler(_job: JobRow, { now }: { now: Date }): Promise<HandlerResult> {
  const result = await runUploadsCleanup(uploadsDb(), getObjectStore(), now);
  if (result.failed > 0) throw new Error(`${result.failed} files not purged`);
}

export async function housekeepingHandler(
  _job: JobRow,
  { db, now }: { db: Db; now: Date },
): Promise<HandlerResult> {
  await deleteExpiredRows(db, now);
}
