import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import {
  auditLog,
  jobs,
  payments,
  policies,
  policyChanges,
  policyVersions,
} from "#/server/db/schema";
import { handleStripeWebhook } from "#/server/payments/webhook";
import {
  BOUGHT_AT,
  boughtBundle,
  boughtCarPolicy,
  presetSubscription,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";
import { signedRequest, stripeEvent, TEST_WEBHOOK_SECRET } from "#/test/stripe-events";
import { fakeStripe } from "#/test/stripe-fake";

import { confirmMyPolicyChange, priceMyPolicyChange } from "./writes";

// Applying a cancellation and settling it in Stripe (6.3d, decisions 3, 5, 6, 10 to 12). Bought on
// 11 Nov 2026, cover from 20 Nov 2026 to 19 Nov 2027; cooling-off runs to the end of 25 Nov.

const IN_COOLING_OFF = new Date("2026-11-20T10:00:00Z");
const LATER = new Date("2027-02-20T10:00:00Z");
const ctx = { headers: new Headers() };
const stripe = fakeStripe();
const held = { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true };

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

async function boughtOn(...ids: string[]) {
  for (const id of ids) {
    await getDb().update(policies).set({ createdAt: BOUGHT_AT }).where(eq(policies.id, id));
  }
}

async function cancel(
  actor: Actor,
  reference: string,
  endsOn: string,
  now: Date,
  key: string = randomUUID(),
) {
  const deps = { now, stripe, jobs: held };
  const priced = await priceMyPolicyChange(
    actor,
    { input: { reference, change: { kind: "cancellation", reason: "cheaper_elsewhere", endsOn } } },
    ctx,
    deps,
  );
  if (!priced.ok || priced.data.status !== "priced") {
    throw new Error(`not priced: ${JSON.stringify(priced)}`);
  }
  const confirm = () =>
    confirmMyPolicyChange(
      actor,
      {
        input: { changeId: priced.data.status === "priced" ? priced.data.changeId : "" },
        idempotencyKey: key,
      },
      ctx,
      deps,
    );
  const confirmed = await confirm();
  if (!confirmed.ok) throw new Error(confirmed.error.message);
  return { priced: priced.data, confirmed: confirmed.data, again: confirm };
}

const policyOf = async (id: string) =>
  (await getDb().select().from(policies).where(eq(policies.id, id)))[0]!;
const audits = async (action: string) =>
  (await getDb().select().from(auditLog)).filter((row) => row.action === action);
const emails = async (template: string) =>
  (await getDb().select().from(jobs)).filter(
    (j) => (j.payload as { template?: string }).template === template,
  );
const paid = async (quoteId: string) =>
  (
    await getDb()
      .select()
      .from(payments)
      .where(and(eq(payments.quoteId, quoteId), eq(payments.status, "succeeded")))
  ).reduce((sum, p) => sum + p.amountPence, 0);

describe("applying a cancellation", () => {
  it("a cooling-off confirm cancels at once: status, cancelled_at, version n+1 with the cancellation part, audit without names, one email", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await boughtOn(policy.id);
    const refund = await paid(policy.quoteId);
    stripe.set("paymentIntents.retrieve", `pi_${policy.quoteId}`, {
      amount: refund,
      latest_charge: { amount_refunded: 0 },
    });
    const { priced, confirmed } = await cancel(
      actor,
      policy.reference,
      "2026-11-20",
      IN_COOLING_OFF,
    );
    expect(confirmed).toEqual({ status: "applied" });

    const after = await policyOf(policy.id);
    expect(after).toMatchObject({ status: "cancelled", version: 2 });
    expect(after.cancelledAt).toEqual(IN_COOLING_OFF);
    if (priced.status !== "priced") return;
    const [change] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, priced.changeId));
    expect(change).toMatchObject({ status: "applied", toVersion: 2 });

    const [version] = await getDb()
      .select()
      .from(policyVersions)
      .where(and(eq(policyVersions.policyId, policy.id), eq(policyVersions.version, 2)));
    expect(version!.snapshot).toMatchObject({
      annualPremiumPence: policy.annualPremiumPence,
      cancellation: {
        reason: "cheaper_elsewhere",
        endsOn: "2026-11-20",
        refundPence: refund,
        coolingOff: true,
      },
    });

    const [row] = await audits("policy.cancelled");
    expect(row).toMatchObject({ entityId: policy.id });
    expect(row!.changes).toEqual({
      reason: "cheaper_elsewhere",
      ends_on: "2026-11-20",
      refund_pence: refund,
      cooling_off: true,
    });
    const sent = await emails("policy_cancelled");
    expect(sent).toHaveLength(1);
    expect(await emails("cancellation_scheduled")).toHaveLength(0);
    expect(stripe.calls["refunds.create"]![0]![0]).toMatchObject({
      payment_intent: `pi_${policy.quoteId}`,
      amount: refund,
    });
  });

  it("an annual cooling-off refund comes back newest payment first", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await boughtOn(policy.id);
    const first = `pi_${policy.quoteId}`;
    // An earlier top-up, applied
    await getDb()
      .insert(policyChanges)
      .values({
        policyId: policy.id,
        customerId: policy.customerId,
        kind: "cover",
        request: {},
        fromVersion: 1,
        toVersion: 1,
        oldAnnualPence: policy.annualPremiumPence,
        newAnnualPence: policy.annualPremiumPence,
        priceBeforePence: 0,
        priceAfterPence: 0,
        outcome: "quoted",
        settlement: "charge",
        amountPence: 4_000,
        status: "applied",
        stripePaymentIntentId: "pi_topup",
        appliedAt: new Date("2026-11-15T10:00:00Z"),
      });
    const purchase = await paid(policy.quoteId);
    stripe.set("paymentIntents.retrieve", first, {
      amount: purchase,
      latest_charge: { amount_refunded: 0 },
    });
    stripe.set("paymentIntents.retrieve", "pi_topup", {
      amount: 4_000,
      latest_charge: { amount_refunded: 0 },
    });
    const { priced } = await cancel(actor, policy.reference, "2026-11-20", IN_COOLING_OFF);
    if (priced.status !== "priced") throw new Error("not priced");
    expect(priced.amountPence).toBe(purchase + 4_000);
    expect(stripe.calls["refunds.create"]).toEqual([
      [
        {
          payment_intent: "pi_topup",
          amount: 4_000,
          metadata: { policy_change_id: priced.changeId },
        },
        { idempotencyKey: `policy-cancel-refund:${priced.changeId}:pi_topup` },
      ],
      [
        {
          payment_intent: first,
          amount: purchase,
          metadata: { policy_change_id: priced.changeId },
        },
        { idempotencyKey: `policy-cancel-refund:${priced.changeId}:${first}` },
      ],
    ]);
  });

  it("a monthly policy alone: its subscription is cancelled with no proration", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    await boughtOn(policy.id);
    await presetSubscription(stripe, policy.quoteId);
    stripe.set("paymentIntents.retrieve", `pi_${policy.quoteId}`, {
      amount: await paid(policy.quoteId),
      latest_charge: { amount_refunded: 0 },
    });
    const { priced } = await cancel(actor, policy.reference, "2026-11-20", IN_COOLING_OFF);
    if (priced.status !== "priced") throw new Error("not priced");
    expect(stripe.calls["subscriptions.cancel"]).toEqual([
      [
        `sub_${policy.quoteId}`,
        { prorate: false, invoice_now: false },
        { idempotencyKey: `policy-cancel-sub:${priced.changeId}` },
      ],
    ]);
    expect(stripe.calls["subscriptions.update"]).toBeUndefined();
    expect((await policyOf(policy.id)).status).toBe("cancelled");
  });

  it("a monthly bundle with the car active: the instalments drop by the home's share on a new active price, and the car is untouched", async () => {
    const { actor, car, home } = await boughtBundle("monthly");
    await boughtOn(car.id, home.id);
    const instalment = await presetSubscription(stripe, home.quoteId);
    stripe.set("paymentIntents.retrieve", `pi_${home.quoteId}`, {
      amount: await paid(home.quoteId),
      latest_charge: { amount_refunded: 0 },
    });
    const { priced } = await cancel(actor, home.reference, "2026-11-20", IN_COOLING_OFF);
    if (priced.status !== "priced") throw new Error("not priced");

    expect(stripe.calls["subscriptions.cancel"]).toBeUndefined();
    const scheduled = await getDb()
      .select()
      .from(payments)
      .where(and(eq(payments.quoteId, home.quoteId), eq(payments.status, "scheduled")))
      .orderBy(asc(payments.instalmentNumber));
    const now = scheduled[0]!.amountPence;
    expect(now).toBeLessThan(instalment);
    expect(now).toBeGreaterThan(0);
    expect(new Set(scheduled.map((p) => p.amountPence))).toEqual(new Set([now]));
    // Each instalment loses the home's share of one, the share its first was refunded: the car
    // goes on paying its own, never less (Damion's manual check: it dropped by 11ths of a year)
    expect(Math.abs(instalment - now - priced.amountPence)).toBeLessThanOrEqual(1);
    const [priceParams] = stripe.calls["prices.create"]![0]! as [Record<string, unknown>];
    expect(priceParams).toMatchObject({
      unit_amount: now,
      product_data: { name: `Kerb monthly instalment, ${home.reference}` },
    });
    expect(stripe.calls["subscriptions.update"]![0]![1]).toMatchObject({
      proration_behavior: "none",
    });
    const carAfter = await policyOf(car.id);
    expect(carAfter).toMatchObject({
      status: "active",
      version: car.version,
      annualPremiumPence: car.annualPremiumPence,
    });
    expect((await policyOf(home.id)).status).toBe("cancelled");
  });

  it("after our own cancel, customer.subscription.deleted changes nothing and queues no email", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    await boughtOn(policy.id);
    await presetSubscription(stripe, policy.quoteId);
    stripe.set("paymentIntents.retrieve", `pi_${policy.quoteId}`, {
      amount: await paid(policy.quoteId),
      latest_charge: { amount_refunded: 0 },
    });
    await cancel(actor, policy.reference, "2026-11-20", IN_COOLING_OFF);
    const before = await policyOf(policy.id);

    const subscriptionId = `sub_${policy.quoteId}`;
    const at = Math.floor(IN_COOLING_OFF.getTime() / 1000) + 5;
    const deleted = {
      id: subscriptionId,
      object: "subscription",
      status: "canceled",
      metadata: { kerb_env: "local" },
      cancel_at: null,
      ended_at: at,
    };
    stripe.set("subscriptions.retrieve", subscriptionId, deleted);
    const response = await handleStripeWebhook(
      signedRequest(stripeEvent("customer.subscription.deleted", deleted, { created: at })),
      { stripe, webhookSecret: TEST_WEBHOOK_SECRET, now: IN_COOLING_OFF, jobs: held },
    );
    expect(response.status).toBe(200);
    expect(await policyOf(policy.id)).toEqual(before);
    expect(await audits("policy.cancelled_unpaid")).toHaveLength(0);
    expect(await emails("policy_cancelled_unpaid")).toHaveLength(0);
  });

  it("a later end day is scheduled: the policy stays active, no Stripe call, the scheduled email and audit", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await boughtOn(policy.id);
    const { priced, confirmed } = await cancel(actor, policy.reference, "2027-05-19", LATER);
    expect(confirmed).toEqual({ status: "scheduled", endsOn: "2027-05-19" });
    if (priced.status !== "priced") return;
    const [row] = await getDb()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.id, priced.changeId));
    expect(row).toMatchObject({ status: "scheduled", toVersion: null });
    expect(await policyOf(policy.id)).toMatchObject({ status: "active", version: 1 });
    expect(stripe.calls).toEqual({});
    const [scheduled] = await audits("policy.cancellation_scheduled");
    expect(scheduled!.changes).toEqual({
      reason: "cheaper_elsewhere",
      ends_on: "2027-05-19",
      refund_pence: priced.amountPence,
      cooling_off: false,
    });
    expect(await emails("cancellation_scheduled")).toHaveLength(1);
    expect(await emails("policy_cancelled")).toHaveLength(0);
  });

  it("the same idempotency key confirms once", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await boughtOn(policy.id);
    const { confirmed, again } = await cancel(
      actor,
      policy.reference,
      "2027-05-19",
      LATER,
      randomUUID(),
    );
    expect(await again()).toEqual({ ok: true, data: confirmed });
    expect(await audits("policy.cancellation_scheduled")).toHaveLength(1);
    expect(await emails("cancellation_scheduled")).toHaveLength(1);
  });
});
