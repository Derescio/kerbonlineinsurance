import { longDay } from "#/features/account/overview-model";
import { todayIso } from "#/features/quote/schemas/dates";
import { authUrls } from "#/server/auth/origins";
import { logSafeError } from "#/server/auth/errors";
import { hasJob, type Db } from "#/server/data/job-rows";
import { loadPolicyForChange } from "#/server/data/policy-change-rows";
import {
  itemDetails,
  offeredRenewals,
  policiesDueForOffer,
  paymentNeededKey,
  policiesRenewedBy,
} from "#/server/data/renewal-rows";
import { withTx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";
import { queueEmail, runSoon } from "#/server/jobs/email";
import type { JobDeps } from "#/server/jobs/types";
import { getStripe, type StripeClient } from "#/server/payments/stripe";

import { chargeRenewal, consentAtFor, refundRenewalCharge, type ChargeResult } from "./charge";
import { expireRenewal, offerRenewal, thingOf } from "./offer";
import { purchaseRenewal } from "./purchase-renewal";
import { renewalDays, renewalStage } from "./renewal";

// The `policies.renewals` daily job (6.3e, decision 13), after the scheduled cancellations, so a
// policy cancelled today is out of the way first. Three passes, each policy or quote in its own
// transaction so one failure doesn't stop the rest:
// 1. offer: live policies 30 days or fewer from their end with no renewal yet (a missed day is
//    caught up);
// 2. charge: offered renewals whose payment day has come and that still auto-renew, unless the
//    customer has already been asked to pay (Pay to renew). Stripe is called outside the
//    transaction; the purchase is written in one. A card that can't be charged asks the customer,
//    once;
// 3. expire: offered renewals past their last moment: the cover ends with the old policy.

export interface RenewalRunResult {
  offered: number;
  renewed: number;
  needsPayment: number;
  expired: number;
  failed: number;
}

const DAY_MS = 86_400_000;
const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const policyUrl = (reference: string) =>
  `${authUrls(getAuthEnv()).baseURL}/account/policies/${reference}`;

async function askToPay(db: Db, quoteId: string, now: Date): Promise<number> {
  return withTx(db, async (tx) => {
    const [first] = await policiesRenewedBy(tx, quoteId);
    const stored = first ? await loadPolicyForChange(tx, first) : null;
    if (!stored) return -1;
    const details = await itemDetails(tx, stored.policy.quoteItemId, stored.product);
    return queueEmail(
      tx,
      {
        to: stored.customer.email,
        template: "renewal_payment_needed",
        params: {
          name: stored.customer.firstName,
          thing: thingOf(stored, details as { property?: { addressLine1: string } }),
          endsOn: longDay(stored.policy.endsOn),
          url: policyUrl(stored.policy.reference),
        },
        idempotencyKey: paymentNeededKey(quoteId),
      },
      now,
    );
  });
}

/**
 * Charges one renewal and writes it. Bought already (a rerun) keeps the payment; a refusal, or a
 * failure writing it, gives the money back, so a customer is never left paying with no policy.
 */
async function chargeOne(
  db: Db,
  quoteId: string,
  now: Date,
  stripe: StripeClient,
): Promise<
  | { kind: "renewed"; jobId: number }
  | { kind: "needs_payment"; jobId: number }
  | { kind: "nothing" }
> {
  const paid: ChargeResult = await chargeRenewal(quoteId, { stripe, now, db });
  if (paid.status === "not_chargeable") return { kind: "nothing" };
  if (paid.status !== "paid") {
    return { kind: "needs_payment", jobId: await askToPay(db, quoteId, now) };
  }
  let result: Awaited<ReturnType<typeof purchaseRenewal>>;
  try {
    result = await withTx(db, async (tx) => {
      const [first] = await policiesRenewedBy(tx, quoteId);
      const consentAt = await consentAtFor(tx, first!);
      return purchaseRenewal(tx, { quoteId, paid, consentAt, now });
    });
  } catch (error) {
    await refundRenewalCharge(paid, quoteId, stripe);
    throw error;
  }
  if (result.status === "renewed") return { kind: "renewed", jobId: result.jobId };
  if (result.status === "already") return { kind: "nothing" };
  console.warn("[renewals] refused after the charge, refunding:", quoteId, result.message);
  await refundRenewalCharge(paid, quoteId, stripe);
  return { kind: "nothing" };
}

export async function runRenewals(
  db: Db,
  now: Date,
  deps: JobDeps,
  /** An asOf test run: only this policy (its reference) */
  opts: { policy?: string } = {},
): Promise<RenewalRunResult> {
  const only = opts.policy ?? null;
  const result: RenewalRunResult = {
    offered: 0,
    renewed: 0,
    needsPayment: 0,
    expired: 0,
    failed: 0,
  };
  const today = todayIso(now);
  let client: StripeClient | undefined;
  const stripe = () => (client ??= deps.stripe ?? getStripe());
  const failed = (step: string, id: string, error: unknown) => {
    result.failed++;
    console.error(`[renewals] ${step} failed:`, id, logSafeError(error));
  };

  // 1. Offer
  for (const policyId of await policiesDueForOffer(db, today, addDays(today, 29), only)) {
    try {
      const offered = await withTx(db, (tx) => offerRenewal(tx, policyId, now));
      if (offered.status === "offered") {
        result.offered++;
        for (const jobId of offered.jobIds) runSoon(db, jobId, deps);
      }
    } catch (error) {
      failed("offer", policyId, error);
    }
  }

  for (const renewal of await offeredRenewals(db, only)) {
    // 3. Expire: the last moment has passed with no payment
    if (renewal.validUntil <= now) {
      try {
        await withTx(db, (tx) =>
          expireRenewal(tx, renewal.quoteId, renewal.autoRenew ? "unpaid" : "opted_out", now),
        );
        result.expired++;
      } catch (error) {
        failed("expire", renewal.quoteId, error);
      }
      continue;
    }
    // 2. Charge, on the payment day or later, once
    if (!renewal.autoRenew || renewalStage(renewal.endsOn, today) !== "charge") continue;
    if (today < renewalDays(renewal.endsOn).paymentDay) continue;
    // Never on the day it was offered: the customer sees the price before it's taken (final review)
    if (renewal.offeredOn >= today) continue;
    if (await hasJob(db, paymentNeededKey(renewal.quoteId))) continue;
    try {
      const outcome = await chargeOne(db, renewal.quoteId, now, stripe());
      if (outcome.kind === "renewed") result.renewed++;
      if (outcome.kind === "needs_payment") result.needsPayment++;
      if (outcome.kind !== "nothing") runSoon(db, outcome.jobId, deps);
    } catch (error) {
      failed("charge", renewal.quoteId, error);
    }
  }
  return result;
}
