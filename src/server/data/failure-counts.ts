import { and, count, gte, inArray, lt } from "drizzle-orm";

import { jobs, securityEvents } from "#/server/db/schema";

import type { Db } from "./job-rows";

// What the daily failure digest counts (8.1b, F-033): src/server/jobs/error-digest.ts

export interface FailureCounts {
  jobs: number;
  signIns: number;
}

/** Failed or dead jobs last touched in [from, to), and failed sign-in and 2FA attempts */
export async function countFailures(db: Db, from: Date, to: Date): Promise<FailureCounts> {
  const [failedJobs] = await db
    .select({ n: count() })
    .from(jobs)
    .where(
      and(
        inArray(jobs.status, ["failed", "dead"]),
        gte(jobs.updatedAt, from),
        lt(jobs.updatedAt, to),
      ),
    );
  const [failedSignIns] = await db
    .select({ n: count() })
    .from(securityEvents)
    .where(
      and(
        inArray(securityEvents.type, ["sign_in_failed", "two_factor_failed"]),
        gte(securityEvents.createdAt, from),
        lt(securityEvents.createdAt, to),
      ),
    );
  return { jobs: failedJobs?.n ?? 0, signIns: failedSignIns?.n ?? 0 };
}
