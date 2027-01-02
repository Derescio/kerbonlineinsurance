import { z } from "zod";

import { countFailures, type FailureCounts } from "#/server/data/failure-counts";
import type { Db } from "#/server/data/job-rows";

import { queueEmail } from "./email";
import type { HandlerResult, JobRow } from "./types";

// The daily failure digest (8.1b, the partial fix for F-033). Logs go to no system that raises
// alerts (Vercel's log drains need a paid plan), so this job counts what the database can see, the
// failed jobs and the failed sign-ins, and emails the operator when either jumps. Counts only:
// no user, email, address or error text goes in the email.

export type { FailureCounts };

/** A day must reach this many of a kind, as well as tripling the week's average, to alert */
export const ALERT_THRESHOLD = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_DAYS = 7;

const average = (history: FailureCounts[], key: keyof FailureCounts) =>
  history.length === 0 ? 0 : history.reduce((sum, day) => sum + day[key], 0) / history.length;

/** Either kind reaching the threshold and over three times its daily average */
export function shouldAlert(today: FailureCounts, history: FailureCounts[]): boolean {
  return (["jobs", "signIns"] as const).some(
    (key) => today[key] >= ALERT_THRESHOLD && today[key] > 3 * average(history, key),
  );
}

const alertAddress = () => z.email().safeParse(process.env.OPS_ALERT_EMAIL?.trim()).data;

export async function errorDigestHandler(
  _job: JobRow,
  { db, now }: { db: Db; now: Date },
): Promise<HandlerResult> {
  const to = alertAddress();
  if (!to) return { skipped: "no alert address" };
  const dayStart = (daysBack: number) => new Date(now.getTime() - (daysBack + 1) * DAY_MS);
  const today = await countFailures(db, dayStart(0), now);
  const history: FailureCounts[] = [];
  for (let back = 1; back <= HISTORY_DAYS; back++) {
    history.push(await countFailures(db, dayStart(back), dayStart(back - 1)));
  }
  if (!shouldAlert(today, history)) return { skipped: "no alert" };
  const round = (n: number) => String(Math.round(n * 10) / 10);
  await queueEmail(
    db,
    {
      to,
      template: "ops_error_digest",
      params: {
        jobs: String(today.jobs),
        jobsAverage: round(average(history, "jobs")),
        signIns: String(today.signIns),
        signInsAverage: round(average(history, "signIns")),
      },
    },
    now,
  );
}
