import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { countFailures } from "#/server/data/failure-counts";
import { closeDb, getDb } from "#/server/db/client";
import { jobs, securityEvents } from "#/server/db/schema";
import { truncateAll } from "#/test/db";
import { makeCustomer } from "#/test/factories";

import { ALERT_THRESHOLD, errorDigestHandler, shouldAlert } from "./error-digest";
import type { JobRow } from "./types";

// F-033 (8.1b, accepted with a partial fix): logs go to no system with alerting, so a daily job
// emails the operator when failed jobs or failed sign-ins jump

const ALERT_TO = "ops@example.com";
const job = {} as JobRow;
const inAMinute = () => new Date(Date.now() + 60_000);

async function failJobs(n: number) {
  await getDb()
    .insert(jobs)
    .values(
      Array.from({ length: n }, (_, i) => ({
        type: "uploads.cleanup",
        payload: {},
        status: "failed",
        idempotencyKey: `failed:${i}`,
      })),
    );
}

const digestEmails = () => getDb().select().from(jobs).where(eq(jobs.type, "email.send"));

beforeEach(async () => {
  await truncateAll();
  vi.stubEnv("OPS_ALERT_EMAIL", ALERT_TO);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(closeDb);

describe("shouldAlert", () => {
  const day = (jobs: number, signIns = 0) => ({ jobs, signIns });

  it("alerts when today is over three times the 7-day average and at least the threshold", () => {
    const week = Array.from({ length: 7 }, () => day(2));
    expect(shouldAlert(day(12), week)).toBe(true);
    expect(shouldAlert(day(6), week)).toBe(false);
  });

  it("alerts on a quiet history once today reaches the threshold", () => {
    expect(ALERT_THRESHOLD).toBe(10);
    expect(shouldAlert(day(10), [])).toBe(true);
    expect(shouldAlert(day(9), [])).toBe(false);
  });

  it("looks at failed sign-ins on their own", () => {
    const week = Array.from({ length: 7 }, () => day(0, 1));
    expect(shouldAlert(day(0, 15), week)).toBe(true);
  });
});

describe("errorDigestHandler", () => {
  it("counts failed jobs and failed sign-ins in the window", async () => {
    await failJobs(3);
    const { userId } = await makeCustomer();
    await getDb()
      .insert(securityEvents)
      .values([
        { userId, type: "sign_in_failed", method: "password" },
        { userId, type: "two_factor_failed", method: "totp" },
        { userId, type: "sign_in", method: "password" },
      ]);
    const from = new Date(Date.now() - 60_000);
    expect(await countFailures(getDb(), from, inAMinute())).toEqual({ jobs: 3, signIns: 2 });
  });

  it("sends nothing on a quiet day", async () => {
    expect(await errorDigestHandler(job, { db: getDb(), now: inAMinute() })).toEqual({
      skipped: "no alert",
    });
    expect(await digestEmails()).toHaveLength(0);
  });

  it("queues one email to OPS_ALERT_EMAIL with the counts only", async () => {
    await failJobs(12);
    await errorDigestHandler(job, { db: getDb(), now: inAMinute() });
    const emails = await digestEmails();
    expect(emails).toHaveLength(1);
    const payload = emails[0]!.payload as { to: string; template: string; params: object };
    expect(payload.to).toBe(ALERT_TO);
    expect(payload.template).toBe("ops_error_digest");
    expect(payload.params).toEqual({
      jobs: "12",
      jobsAverage: "0",
      signIns: "0",
      signInsAverage: "0",
    });
  });

  it("skips when OPS_ALERT_EMAIL isn't set", async () => {
    vi.stubEnv("OPS_ALERT_EMAIL", "");
    await failJobs(12);
    expect(await errorDigestHandler(job, { db: getDb(), now: inAMinute() })).toEqual({
      skipped: "no alert address",
    });
    expect(await digestEmails()).toHaveLength(0);
  });
});
