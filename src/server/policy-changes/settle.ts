import type Stripe from "stripe";

import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import { todayIso } from "#/features/quote/schemas/dates";
import { authUrls } from "#/server/auth/origins";
import { checkoutDb, setStripeCustomerId } from "#/server/data/checkout-rows";
import {
  loadPolicyForChange,
  lockChangeBySession,
  refundablePaymentIntents,
  hasOtherLivePolicyOnQuote,
  shiftScheduledInstalments,
  stripeCustomerOf,
  updatePolicyChange,
  type StoredPolicy,
} from "#/server/data/policy-change-rows";
import { getRatingTables } from "#/server/data/reference";
import { subscriptionForQuote } from "#/server/data/checkout-rows";
import { Tables } from "#/features/rating/tables";
import { withTx, type Tx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";
import { kerbEnv } from "#/server/payments/kerb-env";
import type { JobDeps } from "#/server/jobs/types";
import type { StripeClient } from "#/server/payments/stripe";

import { changePolicy, sendChangeEmail } from "./apply";
import type { CancellationQuote } from "./cancellation";
import { ineligible, refusedChange } from "./eligibility";
import { underwritingFor } from "./approved";
import { priceChange, type PricedChange } from "./price";
import { resolveChange, type ResolvedChange } from "./resolve";

// Settling a confirmed change's difference in Stripe (6.3b, decision 5):
// - annual, dearer: an embedded Checkout for the top-up (startTopUp); the change is applied when
//   checkout.session.completed arrives (completeTopUp), or the payment refunded in full if the
//   policy moved on or the change was abandoned meanwhile (decision 7)
// - annual, cheaper: refunded at once, from the purchase's payment and then the top-ups'
// - monthly: the remaining instalments and the subscription's price move, with no proration, so
//   each invoice keeps its one line (the webhook reads only the first)
// Each Stripe call has an idempotency key from the change, so a retried transaction repeats none.

type Quoted = Extract<PricedChange, { outcome: "quoted" }>;

export interface SettleDeps {
  stripe: StripeClient;
  now: Date;
  jobs?: JobDeps;
}

const SESSION_SECONDS = 30 * 60;

const KIND_LABEL: Record<ResolvedChange["kind"], string> = {
  address: "new address",
  driver_added: "added driver",
  driver_removed: "removed driver",
  cover: "cover change",
  car_replaced: "new car",
  home_contents: "contents update",
  home_security: "security update",
};

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  value == null ? null : typeof value === "string" ? value : value.id;

export async function stripeCustomerFor(tx: Tx, customerId: string, stripe: StripeClient) {
  const found = await stripeCustomerOf(tx, customerId);
  if (found.stripeCustomerId) return found.stripeCustomerId;
  const created = await stripe.customers.create(
    {
      name: found.name,
      email: found.email,
      metadata: { kerb_env: kerbEnv(), kerb_customer_id: customerId },
    },
    { idempotencyKey: `policy-change-customer:${customerId}` },
  );
  await setStripeCustomerId(tx, customerId, created.id);
  return created.id;
}

/** Annual, dearer: an embedded Checkout for the top-up; the change waits for its payment */
export async function startTopUp(
  tx: Tx,
  changeId: string,
  stored: StoredPolicy,
  change: ResolvedChange,
  priced: Quoted,
  deps: SettleDeps,
): Promise<{ clientSecret: string }> {
  const { stripe, now } = deps;
  const { reference } = stored.policy;
  const tags = { kerb_env: kerbEnv(), policy_change_id: changeId };
  // In the key, so a retried confirm (a new expiry) makes a new session rather than a mismatch
  const expiresAt = Math.floor(now.getTime() / 1000) + SESSION_SECONDS;
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      ui_mode: "embedded_page",
      allowed_payment_method_types: ["card"],
      customer: await stripeCustomerFor(tx, stored.policy.customerId, stripe),
      expires_at: expiresAt,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "gbp",
            unit_amount: priced.amountPence,
            product_data: { name: `Change to ${reference}: ${KIND_LABEL[change.kind]}` },
          },
        },
      ],
      metadata: tags,
      // The card is kept for the renewal, as at purchase (6.3e, decision 2)
      payment_intent_data: { metadata: tags, setup_future_usage: "off_session" },
      return_url: `${authUrls(getAuthEnv()).baseURL}/account/policies/${reference}?change=${changeId}`,
    } as Stripe.Checkout.SessionCreateParams,
    { idempotencyKey: `policy-change-topup:${changeId}:${expiresAt}` },
  );
  if (!session.client_secret) throw new Error("Stripe returned a session without a secret");
  await updatePolicyChange(tx, changeId, {
    status: "awaiting_payment",
    stripeSessionId: session.id,
  });
  return { clientSecret: session.client_secret };
}

/**
 * Refunds `pence` from the payment intents in order, each up to what it has left. What this change
 * refunded on a try whose transaction then rolled back still counts as available to it, so a
 * retry asks Stripe for the same refunds under the same keys (and gets them back), never more.
 */
async function refund(
  tx: Tx,
  changeId: string,
  stored: StoredPolicy,
  pence: number,
  stripe: StripeClient,
  { newestFirst = false, keyPrefix = "policy-change-refund" } = {},
): Promise<void> {
  let left = pence;
  let refundId: string | null = null;
  const metadata = { policy_change_id: changeId };
  const [purchase, ...topUps] = await refundablePaymentIntents(
    tx,
    stored.policy.quoteId,
    stored.policy.id,
  );
  const intents = newestFirst ? [...topUps, purchase] : [purchase, ...topUps];
  for (const id of intents.filter((i): i is string => Boolean(i))) {
    if (left <= 0) break;
    const intent = await stripe.paymentIntents.retrieve(id, { expand: ["latest_charge.refunds"] });
    const charge = intent.latest_charge as Stripe.Charge | string | null;
    const known = charge && typeof charge !== "string" ? charge : null;
    const own = (known?.refunds?.data ?? [])
      .filter((r) => r.metadata?.policy_change_id === changeId)
      .reduce((sum, r) => sum + r.amount, 0);
    const available = intent.amount - ((known?.amount_refunded ?? 0) - own);
    if (available <= 0) continue;
    const amount = Math.min(left, available);
    const made = await stripe.refunds.create(
      { payment_intent: id, amount, metadata },
      { idempotencyKey: `${keyPrefix}:${changeId}:${id}` },
    );
    refundId ??= made.id;
    left -= amount;
  }
  if (left > 0) throw new Error(`Refund for change ${changeId} is ${left}p short`);
  await updatePolicyChange(tx, changeId, { stripeRefundId: refundId });
}

/** Monthly: the remaining instalments and the subscription's price, moved by `deltaPence` */
async function moveInstalments(
  tx: Tx,
  changeId: string,
  stored: StoredPolicy,
  deltaPence: number,
  stripe: StripeClient,
): Promise<void> {
  const shifted = await shiftScheduledInstalments(tx, stored.policy.quoteId, deltaPence);
  if (!shifted?.subscriptionId) throw new Error(`No subscription for change ${changeId}`);
  const { subscriptionId, instalmentPence } = shifted;
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const item = subscription.items.data[0];
  if (!item) throw new Error("Stripe returned a subscription without an item");
  // A price of its own, on a new active product: the subscription's product came from
  // Checkout's inline price_data, which Stripe makes inactive, and Stripe refuses any new price
  // on an inactive product (6.3c's E2E against real Stripe)
  const price = await stripe.prices.create(
    {
      currency: "gbp",
      // The instalment the rows now hold, not Stripe's price moved again
      unit_amount: instalmentPence,
      recurring: { interval: "month" },
      product_data: { name: `Kerb monthly instalment, ${stored.policy.reference}` },
    },
    { idempotencyKey: `policy-change-price:${changeId}` },
  );
  await stripe.subscriptions.update(
    subscriptionId,
    { items: [{ id: item.id, price: price.id }], proration_behavior: "none" },
    { idempotencyKey: `policy-change-instalments:${changeId}` },
  );
}

/** After an applied change: the refund (annual) or the new instalments (monthly) */
export async function settleApplied(
  tx: Tx,
  changeId: string,
  stored: StoredPolicy,
  priced: Quoted,
  deps: SettleDeps,
): Promise<void> {
  if (priced.settlement === "refund") {
    await refund(tx, changeId, stored, priced.amountPence, deps.stripe);
  } else if (priced.settlement === "instalments") {
    await moveInstalments(tx, changeId, stored, priced.amountPence, deps.stripe);
  }
}

/**
 * A cancellation applied (6.3d, decision 6), in the transaction that set the policy cancelled, so
 * the customer.subscription.deleted that follows waits on its lock and then finds nothing to
 * cancel: the refund, newest payment first; then a monthly policy's subscription is cancelled, or,
 * while another policy on it is active or lapsed, its instalments drop by this policy's share.
 */
export async function settleCancellation(
  tx: Tx,
  changeId: string,
  stored: StoredPolicy,
  quote: CancellationQuote,
  ownYearPence: number,
  deps: SettleDeps,
): Promise<void> {
  const { stripe } = deps;
  if (quote.refundPence > 0) {
    await refund(tx, changeId, stored, quote.refundPence, stripe, {
      newestFirst: true,
      keyPrefix: "policy-cancel-refund",
    });
  }
  if (stored.quote.paymentPlan !== "monthly") return;
  const subscriptionId = await subscriptionForQuote(tx, stored.policy.quoteId);
  if (!subscriptionId) return;
  if (!(await hasOtherLivePolicyOnQuote(tx, stored.policy.quoteId, stored.policy.id))) {
    await stripe.subscriptions.cancel(
      subscriptionId,
      { prorate: false, invoice_now: false },
      { idempotencyKey: `policy-cancel-sub:${changeId}` },
    );
    return;
  }
  // The bundle carries on: each remaining instalment loses this policy's share of one, its year
  // with the credit charge over the year's 12 instalments. Not its year over the instalments left:
  // the months already paid were refunded or used, so that would take them off again (Damion's
  // manual check, 29 Nov 2026: the car went on paying £4.50 a month too little)
  const tables = await getRatingTables(tx, stored.ratingVersionId);
  const credit = new Tables(tables).param("monthly_credit_charge_rate");
  const each = -Math.round((ownYearPence * (1 + credit)) / 12);
  if (each !== 0) await moveInstalments(tx, changeId, stored, each, stripe);
}

/**
 * checkout.session.completed for a top-up, in its own transaction: applies the change once, or
 * refunds the payment in full when the change can't be made any more
 */
export async function completeTopUp(sessionId: string, deps: SettleDeps): Promise<void> {
  const { stripe, now } = deps;
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== "paid") return;
  const paymentIntent = idOf(session.payment_intent);
  let emailJobId: number | null = null;
  await withTx(checkoutDb(), async (tx) => {
    const row = await lockChangeBySession(tx, sessionId);
    if (!row) {
      console.warn("[stripe] checkout.session.completed: no policy change for the session");
      return;
    }
    if (row.status === "applied" || row.status === "failed") return;

    const fail = async (reason: string) => {
      const made = paymentIntent
        ? await stripe.refunds.create(
            { payment_intent: paymentIntent },
            { idempotencyKey: `policy-change-topup-refund:${row.id}` },
          )
        : null;
      await updatePolicyChange(tx, row.id, {
        status: "failed",
        failureReason: reason,
        stripePaymentIntentId: paymentIntent,
        stripeRefundId: made?.id ?? null,
      });
    };

    if (row.status !== "awaiting_payment") return fail("abandoned");
    const stored = await loadPolicyForChange(tx, row.policyId);
    if (!stored || stored.policy.version !== row.fromVersion) return fail("version_moved");
    const today = todayIso(now);
    // Resolved again, as Confirm does: the catalogue row may be gone since it was priced
    const resolved = await resolveChange(tx, row.request as PolicyChangeRequest);
    if ("refused" in resolved) return fail("refused");
    const change = resolved;
    const tables = await getRatingTables(tx, stored.ratingVersionId);
    if (ineligible(stored, today) || (await refusedChange(tx, stored, change, tables, today))) {
      return fail("refused");
    }
    // An approved referral prices with the handler's approvals and loading (6.11b, decision 10)
    const underwriting = await underwritingFor(tx, row.approvedChangeId, stored.policy, today);
    if (underwriting === "gone") return fail("approval_gone");
    const priced = priceChange(stored, change, tables, today, underwriting);
    if (priced.outcome !== "quoted") return fail("refused");
    // What was paid must be this change's top-up today, or it's all given back
    if (priced.settlement !== "charge" || priced.amountPence !== session.amount_total) {
      return fail("price_changed");
    }
    await updatePolicyChange(tx, row.id, { stripePaymentIntentId: paymentIntent });
    ({ emailJobId } = await changePolicy(tx, {
      stored,
      change,
      priced,
      changeId: row.id,
      actor: null,
      now,
      approvedChangeId: row.approvedChangeId,
    }));
  });
  sendChangeEmail(emailJobId, deps.jobs);
}

/** checkout.session.expired for a top-up: the change is abandoned */
export async function expireTopUp(tx: Tx, sessionId: string): Promise<boolean> {
  const row = await lockChangeBySession(tx, sessionId);
  if (!row) return false;
  if (row.status === "awaiting_payment") {
    await updatePolicyChange(tx, row.id, { status: "abandoned" });
  }
  return true;
}
