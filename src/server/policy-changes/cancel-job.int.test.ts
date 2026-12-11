import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, jobs, payments, policies, policyChanges } from "#/server/db/schema";
import {
  BOUGHT_AT,
  boughtCarPolicy,
  presetSubscription,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";
import { fakeStripe } from "#/test/stripe-fake";

import { runScheduledCancellations } from "./cancel";
import { confirmMyPolicyChange, keepMyPolicy, priceMyPolicyChange } from "./writes";

// The scheduled-cancellations job and Keep my policy (6.3d, decision 5). Bought on 11 Nov 2026,
// cover from 20 Nov 2026 to 19 Nov 2027; cancellations scheduled on 20 Feb 2027.

const LATER = new Date("2027-02-20T10:00:00Z");
const ctx = { headers: new Headers() };
const stripe = fakeStripe();
const held = { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true };
const jobDeps = { ...held, stripe };

let warn: ReturnType<typeof vi.spyOn>;
beforeAll(async () => {
  await setUpPolicyWorld();
  vi.stubEnv("VERCEL_TARGET_ENV", "");
});
beforeEach(async () => {
  await resetPolicyWorld();
  stripe.reset();
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterAll(async () => {
  warn.mockRestore();
  vi.unstubAllEnvs();
  await closeDb();
});

async function scheduled(plan: "annual" | "monthly", endsOn: string) {
  const { actor, policy } = await boughtCarPolicy({ plan });
  await getDb().update(policies).set({ createdAt: BOUGHT_AT }).where(eq(policies.id, policy.id));
  const deps = { now: LATER, stripe, jobs: held };
  const priced = await priceMyPolicyChange(
    actor,
    {
      input: {
        reference: policy.reference,
        change: { kind: "cancellation", reason: "unhappy", endsOn },
      },
    },
    ctx,
    deps,
  );
  if (!priced.ok || priced.data.status !== "priced") throw new Error("not priced");
  const confirmed = await confirmMyPolicyChange(
    actor,
    { input: { changeId: priced.data.changeId }, idempotencyKey: randomUUID() },
    ctx,
    deps,
  );
  expect(confirmed).toEqual({ ok: true, data: { status: "scheduled", endsOn } });
  stripe.set("paymentIntents.retrieve", `pi_${policy.quoteId}`, {
    amount: 500_000,
    latest_charge: { amount_refunded: 0 },
  });
  return { actor, policy, changeId: priced.data.changeId, refund: priced.data.amountPence };
}

const changeOf = async (id: string) =>
  (await getDb().select().from(policyChanges).where(eq(policyChanges.id, id)))[0]!;
const policyOf = async (id: string) =>
  (await getDb().select().from(policies).where(eq(policies.id, id)))[0]!;
const audits = async (action: string) =>
  (await getDb().select().from(auditLog)).filter((row) => row.action === action);
const emails = async (template: string) =>
  (await getDb().select().from(jobs)).filter(
    (j) => (j.payload as { template?: string }).template === template,
  );

describe("runScheduledCancellations", () => {
  it("the job applies a row whose end day has passed and leaves tomorrow's", async () => {
    const due = await scheduled("annual", "2027-03-01");
    const tomorrow = await scheduled("annual", "2027-03-02");
    const result = await runScheduledCancellations(
      getDb(),
      new Date("2027-03-02T03:00:00Z"),
      jobDeps,
    );
    expect(result).toEqual({ applied: 1, withdrawn: 0, failed: 0 });

    const cancelled = await policyOf(due.policy.id);
    expect(cancelled).toMatchObject({ status: "cancelled", version: 2 });
    // Cover ran to the end of 1 March, London time (GMT in March)
    expect(cancelled.cancelledAt).toEqual(new Date("2027-03-02T00:00:00Z"));
    expect(await changeOf(due.changeId)).toMatchObject({ status: "applied", toVersion: 2 });
    expect(stripe.calls["refunds.create"]![0]![0]).toMatchObject({
      payment_intent: `pi_${due.policy.quoteId}`,
      amount: due.refund,
    });
    expect(await emails("policy_cancelled")).toHaveLength(1);

    expect((await policyOf(tomorrow.policy.id)).status).toBe("active");
    expect((await changeOf(tomorrow.changeId)).status).toBe("scheduled");
  });

  it("a day missed is applied the next day, with cancelled_at still the day after the end day", async () => {
    const due = await scheduled("annual", "2027-06-01");
    await runScheduledCancellations(getDb(), new Date("2027-06-04T03:00:00Z"), jobDeps);
    // British Summer Time: London's midnight on 2 June is 23:00 UTC on 1 June
    expect((await policyOf(due.policy.id)).cancelledAt).toEqual(new Date("2027-06-01T23:00:00Z"));
  });

  it("the applied row records the refund the job made, when it differs from the one scheduled", async () => {
    const due = await scheduled("annual", "2027-06-01");
    // A claim, a re-rating or (in a manual check) a moved end day: the job quotes again
    await getDb()
      .update(policyChanges)
      .set({ request: { kind: "cancellation", reason: "unhappy", endsOn: "2027-03-01" } })
      .where(eq(policyChanges.id, due.changeId));
    await runScheduledCancellations(getDb(), new Date("2027-03-02T03:00:00Z"), jobDeps);
    const refunded = (stripe.calls["refunds.create"]![0]![0] as { amount: number }).amount;
    expect(refunded).not.toBe(due.refund);
    expect(await changeOf(due.changeId)).toMatchObject({
      status: "applied",
      amountPence: refunded,
      settlement: "refund",
    });
  });

  it("the job run twice applies once", async () => {
    const due = await scheduled("annual", "2027-03-01");
    const at = new Date("2027-03-02T03:00:00Z");
    await runScheduledCancellations(getDb(), at, jobDeps);
    expect(await runScheduledCancellations(getDb(), at, jobDeps)).toEqual({
      applied: 0,
      withdrawn: 0,
      failed: 0,
    });
    expect(await audits("policy.cancelled")).toHaveLength(1);
    expect(stripe.calls["refunds.create"]).toHaveLength(1);
    expect((await policyOf(due.policy.id)).version).toBe(2);
  });

  it("a monthly cancellation applies even when the next instalment was taken first", async () => {
    const due = await scheduled("monthly", "2027-03-10");
    await presetSubscription(stripe, due.policy.quoteId);
    // Stripe billed 11 March before the job ran
    await getDb()
      .update(payments)
      .set({ status: "succeeded", paidAt: new Date("2027-03-11T01:00:00Z") })
      .where(and(eq(payments.quoteId, due.policy.quoteId), eq(payments.dueOn, "2027-03-11")));
    expect(
      await runScheduledCancellations(getDb(), new Date("2027-03-11T03:00:00Z"), jobDeps),
    ).toEqual({ applied: 1, withdrawn: 0, failed: 0 });
    expect((await policyOf(due.policy.id)).status).toBe("cancelled");
    expect(stripe.calls["subscriptions.cancel"]).toHaveLength(1);
  });

  it("a policy that lapsed before the day: the row is withdrawn, no Stripe call", async () => {
    const due = await scheduled("monthly", "2027-03-10");
    await presetSubscription(stripe, due.policy.quoteId);
    await getDb()
      .update(policies)
      .set({ status: "lapsed", lapsedAt: new Date("2027-03-01T09:00:00Z") })
      .where(eq(policies.id, due.policy.id));
    stripe.reset();
    expect(
      await runScheduledCancellations(getDb(), new Date("2027-03-11T03:00:00Z"), jobDeps),
    ).toEqual({ applied: 0, withdrawn: 1, failed: 0 });
    expect(await changeOf(due.changeId)).toMatchObject({
      status: "withdrawn",
      failureReason: "policy_moved_on",
    });
    expect((await policyOf(due.policy.id)).status).toBe("lapsed");
    expect(stripe.calls).toEqual({});
    expect(await emails("policy_cancelled")).toHaveLength(0);
  });
});

describe("keepMyPolicy", () => {
  async function keep(actor: Actor, changeId: string, key = randomUUID()) {
    return keepMyPolicy(actor, { input: { changeId }, idempotencyKey: key }, ctx, {
      now: LATER,
      jobs: held,
    });
  }

  it("Keep my policy withdraws the row, emails, and changes can be priced again", async () => {
    const { actor, policy, changeId } = await scheduled("annual", "2027-05-19");
    expect(await keep(actor, changeId)).toEqual({ ok: true, data: { status: "withdrawn" } });
    expect(await changeOf(changeId)).toMatchObject({ status: "withdrawn" });
    expect(await policyOf(policy.id)).toMatchObject({ status: "active", version: 1 });
    const [row] = await audits("policy.cancellation_withdrawn");
    expect(row!.changes).toEqual({
      reason: "unhappy",
      ends_on: "2027-05-19",
      refund_pence: (await changeOf(changeId)).amountPence,
      cooling_off: false,
    });
    expect(await emails("cancellation_withdrawn")).toHaveLength(1);
    // Again is a no-op: no second audit or email
    expect(await keep(actor, changeId)).toEqual({ ok: true, data: { status: "withdrawn" } });
    expect(await audits("policy.cancellation_withdrawn")).toHaveLength(1);

    const priced = await priceMyPolicyChange(
      actor,
      {
        input: {
          reference: policy.reference,
          change: { kind: "cover", coverLevel: "plus", addons: [], voluntaryExcessPence: 0 },
        },
      },
      ctx,
      { now: LATER, stripe, jobs: held },
    );
    expect(priced.ok && priced.data.status).toBe("priced");
    // And nothing is left for the job
    expect(
      await runScheduledCancellations(getDb(), new Date("2027-05-20T03:00:00Z"), jobDeps),
    ).toEqual({ applied: 0, withdrawn: 0, failed: 0 });
  });
});
