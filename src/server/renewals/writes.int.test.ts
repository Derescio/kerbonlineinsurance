import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { RENEWAL_LOCKED } from "#/features/renewals/copy";
import { getMyPolicy, listMyPolicies } from "#/server/data/policies";
import { paymentNeededKey } from "#/server/data/renewal-rows";
import { closeDb, getDb } from "#/server/db/client";
import {
  auditLog,
  customers,
  jobs,
  policies,
  quoteItems,
  quotes,
  vehicles,
} from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { boughtCarPolicy, resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import { makePolicy } from "#/test/factories";
import { fakeStripe } from "#/test/stripe-fake";

import { offerRenewal } from "./offer";
import { checkMyRenewal, payMyRenewal, saveMyRenewal } from "./writes";

// Review renewal's writes and the page's renewal reads (6.3e, decisions 6, 7 and 10). The bought
// policies run 2026-11-20 to 2027-11-19: offered on 2027-10-21, charged from 2027-11-17.

const OFFER_AT = new Date("2027-10-21T09:00:00Z");
const ctx = { headers: new Headers() };
const stripe = fakeStripe();
const jobDeps = { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true };

async function offered() {
  const bought = await boughtCarPolicy();
  await getDb()
    .update(customers)
    .set({ stripeCustomerId: `cus_${bought.policy.id}` })
    .where(eq(customers.id, bought.policy.customerId));
  const result = await withTx(getDb(), (tx) => offerRenewal(tx, bought.policy.id, OFFER_AT));
  if (result.status !== "offered") throw new Error("not offered");
  return { ...bought, quoteId: result.quoteId };
}

const save = (
  actor: Parameters<typeof saveMyRenewal>[0],
  input: { reference: string; autoRenew: boolean; annualMileage?: number },
  now = new Date("2027-10-22T09:00:00Z"),
) => saveMyRenewal(actor, { input }, ctx, { now, stripe, jobs: jobDeps });

async function renewalMiles(policyId: string) {
  const [row] = await getDb()
    .select({ miles: vehicles.annualMileage })
    .from(quoteItems)
    .innerJoin(vehicles, eq(vehicles.quoteItemId, quoteItems.id))
    .where(eq(quoteItems.renewalOfPolicyId, policyId));
  return row?.miles ?? null;
}

beforeAll(async () => {
  await setUpPolicyWorld();
  vi.stubEnv("VERCEL_TARGET_ENV", "");
});
beforeEach(async () => {
  await resetPolicyWorld();
  stripe.reset();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await closeDb();
});

describe("the page's renewal", () => {
  it("gives the policy's year with IPT, as paid, beside its premium (Damion's manual check)", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const [quote] = await getDb().select().from(quotes).where(eq(quotes.id, policy.quoteId));
    const detail = await getMyPolicy(actor, { reference: policy.reference });
    expect(detail.annualTotalPence).toBe(quote!.totalPence);
    expect(detail.annualTotalPence).toBeGreaterThan(detail.annualPremiumPence);
  });

  it("is early until it's priced, then shows both boxes, the reason and the mileage", async () => {
    const { actor, policy } = await boughtCarPolicy();
    expect((await getMyPolicy(actor, { reference: policy.reference })).renewal).toEqual({
      stage: "early",
      offerFrom: "2027-10-21",
      autoRenew: true,
      endsOn: "2027-11-19",
    });

    await withTx(getDb(), (tx) => offerRenewal(tx, policy.id, OFFER_AT));

    const renewal = (await getMyPolicy(actor, { reference: policy.reference })).renewal;
    expect(renewal).toMatchObject({
      stage: "offered",
      autoRenew: true,
      next: { per: "yr", from: "2027-11-20" },
      thisYear: { per: "yr" },
      paymentDay: "2027-11-17",
      endsOn: "2027-11-19",
    });
    if (renewal?.stage !== "offered") throw new Error("not offered");
    expect(renewal.reason).toMatch(/^Your price went (up|down) by .+\./);
    expect(renewal.annualMileage).toBeGreaterThan(0);
  });

  it("shows Pay to renew once the customer was asked to pay", async () => {
    const { actor, policy, quoteId } = await offered();
    await getDb()
      .insert(jobs)
      .values({
        type: "email.send",
        payload: {},
        idempotencyKey: paymentNeededKey(quoteId),
        runAfter: OFFER_AT,
      });
    expect((await getMyPolicy(actor, { reference: policy.reference })).renewal).toEqual({
      stage: "needs_payment",
      endsOn: "2027-11-19",
    });
  });
});

describe("saveMyRenewal", () => {
  it("switches auto-renew off, then on, with audit each time", async () => {
    const { actor, policy } = await offered();
    expect(await save(actor, { reference: policy.reference, autoRenew: false })).toEqual({
      ok: true,
      data: { status: "saved" },
    });
    await save(actor, { reference: policy.reference, autoRenew: true });
    const [row] = await getDb().select().from(policies).where(eq(policies.id, policy.id));
    expect(row!.autoRenew).toBe(true);
    const audited = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "policy.renewal_updated"), eq(auditLog.entityId, policy.id)));
    expect(audited.map((a) => a.changes)).toEqual([
      { before: { autoRenew: true }, after: { autoRenew: false } },
      { before: { autoRenew: false }, after: { autoRenew: true } },
    ]);
  });

  it("re-prices the renewal with a new mileage", async () => {
    const { actor, policy, quoteId } = await offered();
    const [before] = await getDb().select().from(quotes).where(eq(quotes.id, quoteId));
    await save(actor, { reference: policy.reference, autoRenew: true, annualMileage: 2_000 });
    expect(await renewalMiles(policy.id)).toBe(2_000);
    const [item] = await getDb()
      .select({ quoteId: quoteItems.quoteId })
      .from(quoteItems)
      .where(eq(quoteItems.renewalOfPolicyId, policy.id));
    const [after] = await getDb().select().from(quotes).where(eq(quotes.id, item!.quoteId));
    expect(after!.totalPence).toBeLessThan(before!.totalPence);
  });

  it("refuses once the payment day has come, and another customer's policy", async () => {
    const { actor, policy } = await offered();
    expect(
      await save(
        actor,
        { reference: policy.reference, autoRenew: false },
        new Date("2027-11-17T09:00:00Z"),
      ),
    ).toMatchObject({ ok: false, error: { message: RENEWAL_LOCKED } });
    const other = await boughtCarPolicy();
    await expect(
      save(other.actor, { reference: policy.reference, autoRenew: false }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("Pay to renew", () => {
  async function paidSession(quoteId: string) {
    const started = stripe.calls["checkout.sessions.create"]!.at(-1)![0] as {
      metadata: Record<string, string>;
    };
    const sessionId = "cs_test_1";
    stripe.set("checkout.sessions.retrieve", sessionId, {
      payment_status: "paid",
      status: "complete",
      amount_total: 0,
      metadata: started.metadata,
      payment_intent: {
        id: "pi_renewal",
        payment_method: { card: { brand: "visa", last4: "4242" } },
      },
    });
    expect(started.metadata.renewal_quote_id).toBe(quoteId);
    return sessionId;
  }

  it("opens a Checkout that saves the card, and its payment writes next year's policy", async () => {
    const { actor, policy, quoteId } = await offered();
    const opened = await payMyRenewal(actor, { input: { reference: policy.reference } }, ctx, {
      now: new Date("2027-11-18T09:00:00Z"),
      stripe,
    });
    expect(opened).toMatchObject({ ok: true, data: { clientSecret: expect.any(String) } });
    const [params] = stripe.calls["checkout.sessions.create"]![0]! as [Record<string, unknown>];
    expect(params).toMatchObject({
      mode: "payment",
      payment_intent_data: { setup_future_usage: "off_session" },
    });
    const sessionId = await paidSession(quoteId);

    expect(
      await checkMyRenewal(actor, { sessionId }, { now: new Date("2027-11-18T09:05:00Z"), stripe }),
    ).toEqual({ status: "renewed" });
    expect(
      await getDb().select().from(policies).where(eq(policies.renewalOfPolicyId, policy.id)),
    ).toHaveLength(1);
    // The webhook arriving too is the same purchase
    expect(
      await checkMyRenewal(actor, { sessionId }, { now: new Date("2027-11-18T09:06:00Z"), stripe }),
    ).toEqual({ status: "already" });
  });

  it("refunds a payment completed after the renewal's last moment (Review Focus 4)", async () => {
    const { actor, policy, quoteId } = await offered();
    await payMyRenewal(actor, { input: { reference: policy.reference } }, ctx, {
      now: new Date("2027-11-19T22:00:00Z"),
      stripe,
    });
    const sessionId = await paidSession(quoteId);
    expect(
      await checkMyRenewal(actor, { sessionId }, { now: new Date("2027-11-20T01:00:00Z"), stripe }),
    ).toEqual({ status: "refunded" });
    expect(stripe.calls["refunds.create"]![0]![0]).toEqual({ payment_intent: "pi_renewal" });
  });

  it("caps a monthly Pay to renew at 12 payments even when Stripe fails once (final review)", async () => {
    const bought = await boughtCarPolicy({ plan: "monthly" });
    await getDb()
      .update(customers)
      .set({ stripeCustomerId: "cus_monthly" })
      .where(eq(customers.id, bought.policy.customerId));
    const offer = await withTx(getDb(), (tx) => offerRenewal(tx, bought.policy.id, OFFER_AT));
    if (offer.status !== "offered") throw new Error("not offered");
    await payMyRenewal(bought.actor, { input: { reference: bought.policy.reference } }, ctx, {
      now: new Date("2027-11-18T09:00:00Z"),
      stripe,
    });
    const started = stripe.calls["checkout.sessions.create"]!.at(-1)![0] as {
      metadata: Record<string, string>;
    };
    const start = Math.floor(Date.parse("2027-11-18T09:01:00Z") / 1000);
    stripe.set("checkout.sessions.retrieve", "cs_monthly", {
      payment_status: "paid",
      status: "complete",
      metadata: started.metadata,
      invoice: "in_pay",
      subscription: {
        id: "sub_pay",
        items: { data: [{ current_period_start: start, price: { unit_amount: 4_000 } }] },
        default_payment_method: { card: { brand: "visa", last4: "4242" } },
        latest_invoice: "in_pay",
      },
    });
    stripe.set("invoices.retrieve", "in_pay", {
      payments: { data: [{ payment: { payment_intent: "pi_pay" } }] },
      lines: { data: [{ period: { start } }] },
    });
    stripe.failOnce("subscriptions.update", new Error("Stripe is down"));
    const check = () =>
      checkMyRenewal(
        bought.actor,
        { sessionId: "cs_monthly" },
        {
          now: new Date("2027-11-18T09:05:00Z"),
          stripe,
        },
      );
    await expect(check()).rejects.toThrow("Stripe is down");
    expect(await check()).toEqual({ status: "renewed" });
    const updates = (stripe.calls["subscriptions.update"] ?? []).filter(([id]) => id === "sub_pay");
    expect(updates).toHaveLength(2);
    expect(updates[1]![1]).toHaveProperty("cancel_at");
  });

  it("won't take another customer's payment for this policy's renewal (8.1a)", async () => {
    const { policy } = await offered();
    const other = await boughtCarPolicy();
    await expect(
      payMyRenewal(other.actor, { input: { reference: policy.reference } }, ctx, {
        now: new Date("2027-11-18T09:00:00Z"),
        stripe,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("isn't another customer's to check", async () => {
    const { actor, policy, quoteId } = await offered();
    await payMyRenewal(actor, { input: { reference: policy.reference } }, ctx, {
      now: new Date("2027-11-18T09:00:00Z"),
      stripe,
    });
    const sessionId = await paidSession(quoteId);
    const other = await boughtCarPolicy();
    await expect(checkMyRenewal(other.actor, { sessionId }, { stripe })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("the overview after a renewal (decision 10)", () => {
  it("hides an ended policy that was renewed, and dates one renewed but not started", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const ended = await makePolicy({
      customerId: policy.customerId,
      startsOn: "2025-01-01",
      endsOn: "2025-12-31",
    });
    await makePolicy({
      customerId: policy.customerId,
      renewalOfPolicyId: ended.id,
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
    });
    await makePolicy({
      customerId: policy.customerId,
      renewalOfPolicyId: policy.id,
      startsOn: "2027-11-20",
      endsOn: "2028-11-19",
    });
    const listed = await listMyPolicies(actor, {});
    expect(listed.map((p) => p.id)).not.toContain(ended.id);
    expect(listed.find((p) => p.id === policy.id)!.renewedStartsOn).toBe("2027-11-20");
  });
});
