import type Stripe from "stripe";

import { authUrls } from "#/server/auth/origins";
import { checkoutDb } from "#/server/data/checkout-rows";
import type { Db } from "#/server/data/job-rows";
import { renewalChargeFacts } from "#/server/data/renewal-rows";
import { monthlyPaymentFor } from "#/server/data/pay-quote";
import type { Tx } from "#/server/db/tx";
import { withTx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";
import { runSoon } from "#/server/jobs/email";
import type { JobDeps } from "#/server/jobs/types";
import { kerbEnv } from "#/server/payments/kerb-env";
import type { StripeClient } from "#/server/payments/stripe";
import { stripeCustomerFor } from "#/server/policy-changes/settle";
import { paidFor, stripeInstalmentDates, twelfthPeriodEnd } from "#/server/quote/fulfil";

import { refundRenewalCharge, type ChargeResult } from "./charge";
import { purchaseRenewal } from "./purchase-renewal";

// Pay to renew (6.3e, decision 6): when the renewal couldn't be charged, the customer pays in an
// embedded Checkout, as at purchase: annual in payment mode, saving the card; monthly as a
// subscription. checkout.session.completed (by its renewal_quote_id) or the policy page's return
// check turns the payment into next year's policy; one that can't be (the quote expired meanwhile)
// is given back.

// Stripe's minimum Session lifetime
const SESSION_SECONDS = 30 * 60;

export async function startRenewalCheckout(
  tx: Tx,
  input: {
    quoteId: string;
    customerId: string;
    reference: string;
    now: Date;
  },
  stripe: StripeClient,
): Promise<{ clientSecret: string } | null> {
  const facts = await renewalChargeFacts(tx, input.quoteId);
  if (!facts || facts.quoteStatus !== "renewal_offered" || facts.paid) return null;
  if (facts.validUntil <= input.now) return null;
  const monthly = facts.plan === "monthly";
  const amount = monthly
    ? await monthlyPaymentFor(tx, facts.ratingVersionIds, facts.totalPence)
    : facts.totalPence;
  const tags = { kerb_env: kerbEnv(), renewal_quote_id: input.quoteId };
  const expiresAt = Math.floor(input.now.getTime() / 1000) + SESSION_SECONDS;
  const session = await stripe.checkout.sessions.create(
    {
      mode: monthly ? "subscription" : "payment",
      ui_mode: "embedded_page",
      allowed_payment_method_types: ["card"],
      customer: await stripeCustomerFor(tx, input.customerId, stripe),
      expires_at: expiresAt,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "gbp",
            unit_amount: amount,
            product_data: { name: `Kerb renewal of ${input.reference}` },
            ...(monthly ? { recurring: { interval: "month" as const } } : {}),
          },
        },
      ],
      metadata: tags,
      ...(monthly
        ? { subscription_data: { metadata: { ...tags, quote_id: input.quoteId } } }
        : { payment_intent_data: { metadata: tags, setup_future_usage: "off_session" as const } }),
      return_url: `${authUrls(getAuthEnv()).baseURL}/account/policies/${input.reference}?renewal={CHECKOUT_SESSION_ID}`,
    } as Stripe.Checkout.SessionCreateParams,
    { idempotencyKey: `renewal-checkout:${input.quoteId}:${expiresAt}` },
  );
  if (!session.client_secret) throw new Error("Stripe returned a session without a secret");
  return { clientSecret: session.client_secret };
}

/** The renewal quote a Pay to renew session is for, or null for any other session */
export const renewalQuoteOf = (session: { metadata?: Record<string, string> | null }) =>
  session.metadata?.renewal_quote_id || null;

export type RenewalCheckoutStatus = "renewed" | "already" | "pending" | "refunded";

/**
 * Turns a paid Pay to renew session into next year's policy. Idempotent with itself: the webhook
 * and the return page may both call it. The customer consents by paying, so that's the consent time.
 */
export async function completeRenewalCheckout(
  sessionId: string,
  deps: { stripe: StripeClient; now: Date; jobs?: JobDeps; db?: Db },
): Promise<RenewalCheckoutStatus> {
  const { stripe, now } = deps;
  const db = deps.db ?? checkoutDb();
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["payment_intent.payment_method", "subscription.default_payment_method"],
  });
  const quoteId = renewalQuoteOf(session as { metadata?: Record<string, string> | null });
  if (!quoteId || session.payment_status !== "paid") return "pending";
  const taken = await paidFor(stripe, session);
  const paid: Extract<ChargeResult, { status: "paid" }> = {
    status: "paid",
    card: taken.card,
    stripe: taken.subscription
      ? {
          subscriptionId: taken.subscription.id,
          invoiceId: taken.subscription.invoiceId ?? undefined,
          paymentIntentId: taken.paymentIntentId ?? undefined,
          instalmentDates: stripeInstalmentDates(taken.subscription.periodStart),
        }
      : { paymentIntentId: taken.paymentIntentId ?? undefined },
  };
  // A monthly plan ends after its 12th period, as a bought one does. Set first, so a retry after
  // any failure sets it again: once the policy is written a retry returns "already" (final review)
  if (taken.subscription) {
    await stripe.subscriptions.update(taken.subscription.id, {
      cancel_at: twelfthPeriodEnd(taken.subscription.periodStart),
    });
  }
  const result = await withTx(db, (tx) =>
    purchaseRenewal(tx, { quoteId, paid, consentAt: now, now }),
  );
  if (result.status === "already") return "already";
  if (result.status === "refused") {
    console.warn("[renewals] Pay to renew refused, refunding:", quoteId, result.message);
    await refundRenewalCharge(paid, quoteId, stripe);
    return "refunded";
  }
  if (deps.jobs) runSoon(db, result.jobId, deps.jobs);
  return "renewed";
}
