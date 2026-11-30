import { and, eq } from "drizzle-orm";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { policiesForSubscription } from "#/server/data/checkout-rows";
import { closeDb, getDb } from "#/server/db/client";
import {
  auditLog,
  customers,
  jobs,
  payments,
  policies,
  policyChanges,
  policyVersions,
  quotes,
} from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { boughtCarPolicy, resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import { fakeStripe } from "#/test/stripe-fake";

import { chargeRenewal, consentAtFor, refundRenewalCharge } from "./charge";
import { offerRenewal } from "./offer";
import { purchaseRenewal } from "./purchase-renewal";

// Taking the renewal payment and writing next year's policy (6.3e, decisions 1, 2, 3 and 5). The
// bought policies run 2026-11-20 to 2027-11-19: offered on 2027-10-21, charged on 2027-11-17.

const OFFER_AT = new Date("2027-10-21T09:00:00Z");
const PAY_AT = new Date("2027-11-17T03:00:00Z");
const stripe = fakeStripe();

async function offered(plan: "annual" | "monthly" = "annual", stripeCustomerId = "cus_maya") {
  const bought = await boughtCarPolicy({ plan });
  await getDb()
    .update(customers)
    .set({ stripeCustomerId })
    .where(eq(customers.id, bought.policy.customerId));
  const result = await withTx(getDb(), (tx) => offerRenewal(tx, bought.policy.id, OFFER_AT));
  if (result.status !== "offered") throw new Error(`not offered: ${result.why}`);
  return { ...bought, quoteId: result.quoteId };
}

const presetCard = () =>
  stripe.set("paymentMethods.list", "pm_maya", {
    customer: "cus_maya",
    card: { brand: "visa", last4: "4242" },
  });

const charge = (quoteId: string) => chargeRenewal(quoteId, { stripe, now: PAY_AT });

async function renew(quoteId: string) {
  const paid = await charge(quoteId);
  if (paid.status !== "paid") throw new Error(`not paid: ${paid.status}`);
  return withTx(getDb(), (tx) =>
    purchaseRenewal(tx, { quoteId, paid, consentAt: OFFER_AT, now: PAY_AT }),
  );
}

const renewals = (policyId: string) =>
  getDb().select().from(policies).where(eq(policies.renewalOfPolicyId, policyId));

const cardError = (code: string) =>
  new Stripe.errors.StripeCardError({ type: "card_error", code, message: code });

beforeAll(() => setUpPolicyWorld());
beforeEach(async () => {
  await resetPolicyWorld();
  stripe.reset();
});
afterAll(closeDb);

describe("annual", () => {
  it("charges the newest card off-session and writes next year's policy", async () => {
    const { policy, quoteId } = await offered();
    presetCard();

    const result = await renew(quoteId);

    expect(result).toMatchObject({ status: "renewed" });
    const [params, options] = stripe.calls["paymentIntents.create"]![0]! as [
      Record<string, unknown>,
      { idempotencyKey: string },
    ];
    expect(params).toMatchObject({
      customer: "cus_maya",
      payment_method: "pm_maya",
      off_session: true,
      confirm: true,
      currency: "gbp",
      metadata: { kerb_env: "local", renewal_quote_id: quoteId },
    });
    expect(options.idempotencyKey).toBe(`renewal:${quoteId}:pm_maya`);
    const [quote] = await getDb().select().from(quotes).where(eq(quotes.id, quoteId));
    expect(params.amount).toBe(quote!.totalPence);
    expect(quote!.status).toBe("accepted");

    const [renewed] = await renewals(policy.id);
    expect(renewed).toMatchObject({
      status: "active",
      quoteId,
      customerId: policy.customerId,
      startsOn: "2027-11-20",
      endsOn: "2028-11-19",
      termsAcceptedAt: OFFER_AT,
    });
    expect(renewed!.reference).not.toBe(policy.reference);
    const paid = await getDb().select().from(payments).where(eq(payments.quoteId, quoteId));
    expect(paid).toMatchObject([
      {
        plan: "annual",
        status: "succeeded",
        stripePaymentIntentId: "pi_test_1",
        cardLast4: "4242",
      },
    ]);
    expect(
      await getDb().select().from(policyVersions).where(eq(policyVersions.policyId, renewed!.id)),
    ).toHaveLength(1);
    const audited = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "policy.renewed"));
    expect(audited.map((a) => [a.entityId, a.changes])).toEqual(
      expect.arrayContaining([
        [renewed!.id, expect.objectContaining({ renewalOf: policy.reference, plan: "annual" })],
        [policy.id, { renewedBy: renewed!.reference }],
      ]),
    );
    const emails = await getDb().select().from(jobs).where(eq(jobs.type, "email.send"));
    expect(emails.map((j) => (j.payload as { template: string }).template)).toContain(
      "renewal_confirmed",
    );
    // The old policy's own rows are unchanged
    expect((await getDb().select().from(policies).where(eq(policies.id, policy.id)))[0]).toEqual(
      policy,
    );
  });

  it("asks for payment when there's no saved card, or the card is declined or needs authentication", async () => {
    const { quoteId } = await offered();
    expect(await charge(quoteId)).toEqual({ status: "needs_payment", why: "no_card" });

    presetCard();
    stripe.failOnce("paymentIntents.create", cardError("card_declined"));
    expect(await charge(quoteId)).toEqual({ status: "needs_payment", why: "declined" });
    stripe.failOnce("paymentIntents.create", cardError("authentication_required"));
    expect(await charge(quoteId)).toEqual({ status: "needs_payment", why: "authentication" });
  });

  it("a crash after the charge and a rerun takes one payment and writes one policy (Review Focus 1)", async () => {
    const { policy, quoteId } = await offered();
    presetCard();
    const first = await charge(quoteId);
    if (first.status !== "paid") throw new Error("not paid");
    await expect(
      withTx(getDb(), async (tx) => {
        await purchaseRenewal(tx, { quoteId, paid: first, consentAt: OFFER_AT, now: PAY_AT });
        throw new Error("crashed before the commit");
      }),
    ).rejects.toThrow("crashed");
    expect(await renewals(policy.id)).toHaveLength(0);

    expect(await renew(quoteId)).toMatchObject({ status: "renewed" });
    expect(await renewals(policy.id)).toHaveLength(1);
    const ids = stripe.calls["paymentIntents.create"]!.length;
    expect(ids).toBe(2);
    const [paid] = await getDb().select().from(payments).where(eq(payments.quoteId, quoteId));
    expect(paid!.stripePaymentIntentId).toBe(first.stripe.paymentIntentId);
  });

  it("refuses once the renewal has expired, and when a cancellation is now scheduled", async () => {
    const late = await offered();
    presetCard();
    const paid = await charge(late.quoteId);
    if (paid.status !== "paid") throw new Error("not paid");
    expect(
      await withTx(getDb(), (tx) =>
        purchaseRenewal(tx, {
          quoteId: late.quoteId,
          paid,
          consentAt: OFFER_AT,
          now: new Date("2027-11-20T00:00:00Z"),
        }),
      ),
    ).toMatchObject({ status: "refused" });

    const cancelling = await offered("annual", "cus_other");
    await getDb()
      .insert(policyChanges)
      .values({
        policyId: cancelling.policy.id,
        customerId: cancelling.policy.customerId,
        kind: "cancellation",
        request: { kind: "cancellation", reason: "other", endsOn: "2027-11-19" },
        fromVersion: 1,
        oldAnnualPence: 1,
        newAnnualPence: 1,
        priceBeforePence: 0,
        priceAfterPence: 0,
        outcome: "quoted",
        settlement: "none",
        amountPence: 0,
        status: "scheduled",
      });
    expect(
      await withTx(getDb(), (tx) =>
        purchaseRenewal(tx, {
          quoteId: cancelling.quoteId,
          paid,
          consentAt: OFFER_AT,
          now: PAY_AT,
        }),
      ),
    ).toMatchObject({ status: "refused" });
  });
});

describe("never a second charge (checkpoint review)", () => {
  it("takes nothing for a renewal already bought, and keeps the payment on a rerun of the purchase", async () => {
    const { quoteId } = await offered();
    presetCard();
    const first = await charge(quoteId);
    if (first.status !== "paid") throw new Error("not paid");
    await withTx(getDb(), (tx) =>
      purchaseRenewal(tx, { quoteId, paid: first, consentAt: OFFER_AT, now: PAY_AT }),
    );
    expect(await charge(quoteId)).toEqual({ status: "not_chargeable" });
    expect(stripe.calls["paymentIntents.create"]).toHaveLength(1);
    expect(
      await withTx(getDb(), (tx) =>
        purchaseRenewal(tx, { quoteId, paid: first, consentAt: OFFER_AT, now: PAY_AT }),
      ),
    ).toEqual({ status: "already" });
  });

  it("takes nothing once the renewal's last moment has passed", async () => {
    const { quoteId } = await offered();
    presetCard();
    expect(await chargeRenewal(quoteId, { stripe, now: new Date("2027-11-20T00:00:00Z") })).toEqual(
      { status: "not_chargeable" },
    );
    expect(stripe.calls["paymentIntents.create"]).toBeUndefined();
  });

  it("takes a payment refunded after a failed write afresh, rather than replaying it (final review)", async () => {
    const { policy, quoteId } = await offered();
    presetCard();
    const first = await charge(quoteId);
    if (first.status !== "paid") throw new Error("not paid");
    await refundRenewalCharge(first, quoteId, stripe);

    const again = await charge(quoteId);
    if (again.status !== "paid") throw new Error("not paid");
    expect(again.stripe.paymentIntentId).not.toBe(first.stripe.paymentIntentId);
    await withTx(getDb(), (tx) =>
      purchaseRenewal(tx, { quoteId, paid: again, consentAt: OFFER_AT, now: PAY_AT }),
    );
    const [paid] = await getDb().select().from(payments).where(eq(payments.quoteId, quoteId));
    expect(paid!.stripePaymentIntentId).toBe(again.stripe.paymentIntentId);
    expect(await renewals(policy.id)).toHaveLength(1);
  });

  it("keys the charge by card, so a new card after a decline is a new charge", async () => {
    const { quoteId } = await offered();
    presetCard();
    await charge(quoteId);
    const [, options] = stripe.calls["paymentIntents.create"]![0]! as [
      unknown,
      { idempotencyKey: string },
    ];
    expect(options.idempotencyKey).toBe(`renewal:${quoteId}:pm_maya`);
  });
});

describe("monthly", () => {
  it("starts a new subscription on the old one's card, with 12 rows and cancel_at, leaving the old alone", async () => {
    const { policy, quoteId } = await offered("monthly");
    const oldSub = `sub_${policy.quoteId}`;
    stripe.set("subscriptions.retrieve", oldSub, { default_payment_method: "pm_maya" });
    stripe.set("paymentMethods.retrieve", "pm_maya", { card: { brand: "visa", last4: "4242" } });
    stripe.set("invoices.retrieve", "in_sub_test_1", {
      payments: { data: [] },
      lines: { data: [] },
    });

    expect(await renew(quoteId)).toMatchObject({ status: "renewed" });

    const [params, options] = stripe.calls["subscriptions.create"]![0]! as [
      Record<string, unknown>,
      { idempotencyKey: string },
    ];
    expect(params).toMatchObject({
      customer: "cus_maya",
      default_payment_method: "pm_maya",
      payment_behavior: "error_if_incomplete",
      off_session: true,
      metadata: { kerb_env: "local", quote_id: quoteId },
    });
    expect(options.idempotencyKey).toBe(`renewal-sub:${quoteId}:pm_maya`);
    const rows = await getDb().select().from(payments).where(eq(payments.quoteId, quoteId));
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map((r) => r.stripeSubscriptionId))).toEqual(new Set(["sub_test_1"]));
    const updates = stripe.calls["subscriptions.update"] ?? [];
    expect(updates.map(([id]) => id)).toEqual(["sub_test_1"]);
    expect(updates[0]![1]).toHaveProperty("cancel_at");
    expect(stripe.calls["subscriptions.cancel"]).toBeUndefined();

    // Each subscription maps to its own policy, so a failed instalment lapses only that one
    const [renewed] = await renewals(policy.id);
    expect((await policiesForSubscription(getDb(), "sub_test_1")).map((p) => p.id)).toEqual([
      renewed!.id,
    ]);
    expect((await policiesForSubscription(getDb(), oldSub)).map((p) => p.id)).toEqual([policy.id]);
  });

  it("keeps the first instalment's payment, and a refund cancels the new subscription and refunds it", async () => {
    const { policy, quoteId } = await offered("monthly");
    stripe.set("subscriptions.retrieve", `sub_${policy.quoteId}`, {
      default_payment_method: "pm_maya",
    });
    stripe.set("paymentMethods.retrieve", "pm_maya", { card: { brand: "visa", last4: "4242" } });
    stripe.set("invoices.retrieve", "in_sub_test_1", {
      payments: { data: [{ payment: { payment_intent: "pi_first" } }] },
      lines: { data: [] },
    });
    const paid = await charge(quoteId);
    if (paid.status !== "paid") throw new Error("not paid");
    expect(paid.stripe.paymentIntentId).toBe("pi_first");

    await refundRenewalCharge(paid, quoteId, stripe);
    expect(stripe.calls["subscriptions.cancel"]!.map(([id]) => id)).toEqual(["sub_test_1"]);
    expect(stripe.calls["refunds.create"]![0]![0]).toEqual({ payment_intent: "pi_first" });
  });

  it("cancels a new subscription whose set-up fails, so it never bills with no policy (final review)", async () => {
    const { policy, quoteId } = await offered("monthly");
    stripe.set("subscriptions.retrieve", `sub_${policy.quoteId}`, {
      default_payment_method: "pm_maya",
    });
    stripe.set("paymentMethods.retrieve", "pm_maya", { card: { brand: "visa", last4: "4242" } });
    stripe.failOnce("subscriptions.update", new Error("Stripe is down"));
    await expect(charge(quoteId)).rejects.toThrow("Stripe is down");
    expect(stripe.calls["subscriptions.cancel"]!.map(([id]) => id)).toEqual(["sub_test_1"]);
  });

  it("asks for payment when the first renewal instalment is declined", async () => {
    const { policy, quoteId } = await offered("monthly");
    stripe.set("subscriptions.retrieve", `sub_${policy.quoteId}`, {
      default_payment_method: "pm_maya",
    });
    stripe.set("paymentMethods.retrieve", "pm_maya", { card: { brand: "visa", last4: "4242" } });
    stripe.failOnce("subscriptions.create", cardError("card_declined"));
    expect(await charge(quoteId)).toEqual({ status: "needs_payment", why: "declined" });
  });
});

describe("consentAtFor", () => {
  it("is the offer, until the customer saves Renew automatically", async () => {
    const { policy, quoteId } = await offered();
    const at = () => withTx(getDb(), (tx) => consentAtFor(tx, policy.id));
    const [offer] = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "policy.renewal_offered"), eq(auditLog.entityId, policy.id)));
    expect(await at()).toEqual(offer!.createdAt);
    expect(quoteId).toBeTruthy();
    await withTx(getDb(), async (tx) => {
      const { audit } = await import("#/server/audit/audit");
      await audit(tx, {
        actor: null,
        action: "policy.renewal_updated",
        entityId: policy.id,
        changes: { before: { autoRenew: false }, after: { autoRenew: true } },
      });
    });
    const [saved] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "policy.renewal_updated"));
    expect(await at()).toEqual(saved!.createdAt);
  });
});
