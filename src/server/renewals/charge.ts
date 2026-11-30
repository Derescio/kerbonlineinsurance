import Stripe from "stripe";

import { monthlyPaymentFor } from "#/server/data/pay-quote";
import { checkoutDb } from "#/server/data/checkout-rows";
import type { Db } from "#/server/data/job-rows";
import {
  renewalChargeFacts,
  renewalConsentRows,
  type RenewalChargeFacts,
} from "#/server/data/renewal-rows";
import type { Tx } from "#/server/db/tx";
import { kerbEnv } from "#/server/payments/kerb-env";
import type { StripeClient } from "#/server/payments/stripe";
import type { PurchaseInput } from "#/server/quote/purchase";
import {
  brandName,
  firstInvoice,
  stripeInstalmentDates,
  twelfthPeriodEnd,
} from "#/server/quote/fulfil";

// Taking a renewal's payment (6.3e, decisions 2 and 3), outside any transaction: Stripe is called,
// then purchaseRenewal writes the policy in one. Annual charges the customer's newest saved card
// off-session; monthly starts a new subscription on the old one's card, its first invoice paid at
// once, ending after 12 periods. Each Stripe call has the renewal quote's id in its idempotency
// key, so a rerun after a crash between the charge and the commit gets the same payment back.

export type ChargeResult =
  | { status: "paid"; card: { brand: string; last4: string }; stripe: PurchaseInput["stripe"] }
  | { status: "needs_payment"; why: "no_card" | "declined" | "authentication" }
  /** Already bought, no longer offered, or past its last moment: nothing is charged */
  | { status: "not_chargeable" };

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  value == null ? null : typeof value === "string" ? value : value.id;

/** A card error as the renewal's outcome; anything else is Stripe failing, so it's thrown */
function needsPayment(error: unknown): ChargeResult {
  if (error instanceof Stripe.errors.StripeCardError) {
    return {
      status: "needs_payment",
      why: error.code === "authentication_required" ? "authentication" : "declined",
    };
  }
  throw error;
}

type RenewalFacts = RenewalChargeFacts & { quoteId: string; db: Db };

async function factsFor(db: Db, quoteId: string): Promise<RenewalFacts> {
  const facts = await renewalChargeFacts(db, quoteId);
  if (!facts) throw new Error("No renewal quote");
  return { ...facts, quoteId, db };
}

/** The Stripe customer's newest saved card */
async function newestCard(stripe: StripeClient, customer: string) {
  const cards = await stripe.paymentMethods.list({ customer, type: "card" });
  const card = cards.data[0];
  return card?.card ? { id: card.id, card: card.card } : null;
}

async function chargeAnnual(facts: RenewalFacts, stripe: StripeClient): Promise<ChargeResult> {
  if (!facts.stripeCustomerId) return { status: "needs_payment", why: "no_card" };
  const card = await newestCard(stripe, facts.stripeCustomerId);
  if (!card) return { status: "needs_payment", why: "no_card" };
  let intent: Stripe.PaymentIntent;
  // The card is in the key: a new card after a decline is a new charge, not a replay. A replay of
  // a payment that was refunded (its write failed) isn't a payment: it's taken afresh, keyed by
  // the refunded one, so the policy is never written against money already given back.
  let key = `renewal:${facts.quoteId}:${card.id}`;
  for (let attempt = 0; ; attempt++) {
    try {
      intent = await stripe.paymentIntents.create(
        {
          amount: facts.totalPence,
          currency: "gbp",
          customer: facts.stripeCustomerId,
          payment_method: card.id,
          off_session: true,
          confirm: true,
          metadata: { kerb_env: kerbEnv(), renewal_quote_id: facts.quoteId },
          expand: ["latest_charge"],
        },
        { idempotencyKey: key },
      );
    } catch (error) {
      return needsPayment(error);
    }
    const charge = intent.latest_charge as { refunded?: boolean } | string | null;
    const refunded = typeof charge === "object" && charge?.refunded === true;
    if (!refunded) break;
    if (attempt >= 3) throw new Error("Renewal payment keeps replaying a refunded charge");
    key = `renewal:${facts.quoteId}:${card.id}:after:${intent.id}`;
  }
  if (intent.status !== "succeeded") return { status: "needs_payment", why: "authentication" };
  return {
    status: "paid",
    card: { brand: brandName(card.card.brand), last4: card.card.last4 },
    stripe: { paymentIntentId: intent.id },
  };
}

async function chargeMonthly(facts: RenewalFacts, stripe: StripeClient): Promise<ChargeResult> {
  if (!facts.stripeCustomerId) return { status: "needs_payment", why: "no_card" };
  // The old subscription's card, or else the customer's newest saved one
  const old = facts.oldSubscriptionId
    ? await stripe.subscriptions.retrieve(facts.oldSubscriptionId)
    : null;
  const subscriptionCard = idOf(old?.default_payment_method as string | { id: string } | null);
  const method = subscriptionCard
    ? await stripe.paymentMethods.retrieve(subscriptionCard)
    : await newestCard(stripe, facts.stripeCustomerId);
  const cardId = subscriptionCard ?? method?.id ?? null;
  if (!cardId || !method?.card) return { status: "needs_payment", why: "no_card" };

  const instalment = await monthlyPaymentFor(facts.db, facts.ratingVersionIds, facts.totalPence);
  // A price of its own on a new active product, as 6.3c's fix does
  const price = await stripe.prices.create(
    {
      currency: "gbp",
      unit_amount: instalment,
      recurring: { interval: "month" },
      product_data: { name: `Kerb monthly instalment, renewal of ${facts.policyReference}` },
    },
    { idempotencyKey: `renewal-price:${facts.quoteId}` },
  );
  let subscription: Stripe.Subscription;
  // As for annual: a replay of a subscription already cancelled (its write failed) starts afresh
  let key = `renewal-sub:${facts.quoteId}:${cardId}`;
  for (let attempt = 0; ; attempt++) {
    try {
      subscription = await stripe.subscriptions.create(
        {
          customer: facts.stripeCustomerId,
          default_payment_method: cardId,
          items: [{ price: price.id }],
          payment_behavior: "error_if_incomplete",
          off_session: true,
          metadata: { kerb_env: kerbEnv(), quote_id: facts.quoteId },
        },
        { idempotencyKey: key },
      );
    } catch (error) {
      return needsPayment(error);
    }
    if (subscription.status !== "canceled") break;
    if (attempt >= 3) throw new Error("Renewal subscription keeps replaying a cancelled one");
    key = `renewal-sub:${facts.quoteId}:${cardId}:after:${subscription.id}`;
  }
  if (subscription.status !== "active") {
    await stripe.subscriptions.cancel(subscription.id, { prorate: false, invoice_now: false });
    return { status: "needs_payment", why: "authentication" };
  }
  const periodStart =
    subscription.items.data[0]?.current_period_start || Math.floor(Date.now() / 1000);
  const invoiceId = idOf(subscription.latest_invoice as string | { id: string } | null);
  let first: Awaited<ReturnType<typeof firstInvoice>> | null = null;
  try {
    // Ends after its 12th period, as a bought plan does (5.6b)
    await stripe.subscriptions.update(subscription.id, {
      cancel_at: twelfthPeriodEnd(periodStart),
    });
    // The first instalment's payment, so a refusal can refund it
    first = invoiceId ? await firstInvoice(stripe, invoiceId) : null;
  } catch (error) {
    // Never left running with no policy: cancelled, and its first payment given back if known
    await stripe.subscriptions.cancel(subscription.id, { prorate: false, invoice_now: false });
    const taken = invoiceId ? await firstInvoice(stripe, invoiceId).catch(() => null) : null;
    if (taken?.paymentIntentId) {
      await stripe.refunds.create(
        { payment_intent: taken.paymentIntentId },
        { idempotencyKey: `renewal-refund:${facts.quoteId}:${taken.paymentIntentId}` },
      );
    }
    throw error;
  }
  return {
    status: "paid",
    card: { brand: brandName(method.card.brand), last4: method.card.last4 },
    stripe: {
      subscriptionId: subscription.id,
      invoiceId: invoiceId ?? undefined,
      paymentIntentId: first?.paymentIntentId ?? undefined,
      instalmentDates: stripeInstalmentDates(periodStart),
    },
  };
}

/** Takes the renewal quote's payment, or says why the customer must pay it themselves */
export async function chargeRenewal(
  quoteId: string,
  deps: { stripe: StripeClient; now: Date; db?: Db },
): Promise<ChargeResult> {
  const facts = await factsFor(deps.db ?? checkoutDb(), quoteId);
  // Never a second charge: once bought (payment rows), no longer offered, or out of date, nothing
  // is taken, whatever Stripe's idempotency keys would still replay
  if (facts.quoteStatus !== "renewal_offered" || facts.paid || facts.validUntil <= deps.now) {
    return { status: "not_chargeable" };
  }
  return facts.plan === "monthly"
    ? chargeMonthly(facts, deps.stripe)
    : chargeAnnual(facts, deps.stripe);
}

/**
 * Gives back a renewal payment that couldn't be turned into a policy: the new subscription
 * cancelled (so it never bills again) and the payment refunded. Keyed, so a retry is the same
 * refund.
 */
export async function refundRenewalCharge(
  paid: Extract<ChargeResult, { status: "paid" }>,
  quoteId: string,
  stripe: StripeClient,
): Promise<void> {
  if (paid.stripe.subscriptionId) {
    await stripe.subscriptions.cancel(paid.stripe.subscriptionId, {
      prorate: false,
      invoice_now: false,
    });
  }
  if (paid.stripe.paymentIntentId) {
    await stripe.refunds.create(
      { payment_intent: paid.stripe.paymentIntentId },
      { idempotencyKey: `renewal-refund:${quoteId}:${paid.stripe.paymentIntentId}` },
    );
  }
}

/**
 * When the customer consented to the automatic renewal (decision 1): the last time they saved
 * "Renew automatically", or else the renewal offer, which emailed them the price and payment day
 */
export async function consentAtFor(tx: Tx, policyId: string): Promise<Date> {
  const rows = await renewalConsentRows(tx, policyId);
  const saved = rows.find(
    (r) =>
      r.action === "policy.renewal_updated" &&
      (r.changes as { after?: { autoRenew?: boolean } } | null)?.after?.autoRenew === true,
  );
  const offered = rows.find((r) => r.action === "policy.renewal_offered");
  return (saved ?? offered)?.createdAt ?? new Date();
}
