import { longDay } from "#/features/account/overview-model";
import { formatPounds } from "#/features/rating/money";
import { audit } from "#/server/audit/audit";
import { authUrls } from "#/server/auth/origins";
import { getAccountState, lockUser } from "#/server/data/account";
import { hasExpired, lockCustomer, lockQuote, purchaseItems } from "#/server/data/pay-quote";
import {
  hasScheduledCancellation,
  lockPolicies,
  renewalLinks,
  renewalOwner,
} from "#/server/data/renewal-rows";
import type { Tx } from "#/server/db/tx";
import { getAuthEnv } from "#/server/env";
import { queueEmail } from "#/server/jobs/email";
import { writePurchase } from "#/server/quote/purchase";

import type { ChargeResult } from "./charge";
import { renewalDays } from "./renewal";

// Writing next year's policy once its payment is taken (6.3e, decision 1): one transaction that
// locks the user, customer and renewal quote as purchase() does, checks the quote is still offered
// and in date and that each policy it renews is still active with no scheduled cancellation, then
// writes the policies through purchase()'s own steps with renewal_of_policy_id, `policy.renewed`
// on the new and the old policy, and the renewal_confirmed email. A refusal writes nothing: the
// caller refunds what it took.

export type RenewalPurchase =
  | { status: "renewed"; policyIds: string[]; jobId: number }
  /** Bought already (a rerun, or the other of two runs): the payment is the policy's, keep it */
  | { status: "already" }
  | { status: "refused"; message: string };

const policyUrl = (reference: string) =>
  `${authUrls(getAuthEnv()).baseURL}/account/policies/${reference}`;

export async function purchaseRenewal(
  tx: Tx,
  input: {
    quoteId: string;
    paid: Extract<ChargeResult, { status: "paid" }>;
    consentAt: Date;
    now: Date;
  },
): Promise<RenewalPurchase> {
  const { quoteId, now } = input;
  const owner = await renewalOwner(tx, quoteId);
  if (!owner) return { status: "refused", message: "not_a_renewal" };
  // In purchase()'s order, so a renewal and an account delete queue rather than deadlock
  if (!(await lockUser(tx, owner.userId, "write"))) {
    return { status: "refused", message: "not_a_renewal" };
  }
  const customer = await lockCustomer(tx, owner.customerId);
  if (!customer) return { status: "refused", message: "not_a_renewal" };
  // As purchase() refuses: a closing account isn't sold another year
  if ((await getAccountState(tx, owner.userId)).kind !== "active") {
    return { status: "refused", message: "account_closing" };
  }
  const quote = await lockQuote(tx, quoteId, owner.customerId);
  if (!quote) return { status: "refused", message: "not_a_renewal" };
  if (quote.status === "accepted") return { status: "already" };
  if (quote.status !== "renewal_offered") return { status: "refused", message: "not_offered" };
  if (hasExpired(quote.validUntil, now)) return { status: "refused", message: "expired" };

  const renewalOf = await renewalLinks(tx, quoteId);
  const old = await lockPolicies(tx, [...renewalOf.values()]);
  if (old.length === 0 || old.some((p) => p.status !== "active")) {
    return { status: "refused", message: "not_active" };
  }
  if (
    await hasScheduledCancellation(
      tx,
      old.map((p) => p.id),
    )
  ) {
    return { status: "refused", message: "cancellation_scheduled" };
  }

  const items = await purchaseItems(tx, quoteId);
  const plan = owner.plan === "monthly" ? "monthly" : "annual";
  const { startsOn } = renewalDays(old[0]!.endsOn);
  const written = await writePurchase(tx, {
    customerId: customer.id,
    quote,
    items,
    plan,
    startsOn,
    card: input.paid.card,
    stripe: input.paid.stripe,
    now,
    detailsConfirmedAt: input.consentAt,
    coverAcknowledgedAt: input.consentAt,
    renewalOf,
  });

  const byId = new Map(old.map((p) => [p.id, p]));
  for (const policy of written.bought) {
    const previous = byId.get(renewalOf.get(policy.quoteItemId)!)!;
    await audit(tx, {
      actor: null,
      action: "policy.renewed",
      entityId: policy.id,
      changes: { renewalOf: previous.reference, plan, amountPence: written.amountPence },
    });
    await audit(tx, {
      actor: null,
      action: "policy.renewed",
      entityId: previous.id,
      changes: { renewedBy: policy.reference },
    });
  }

  const car = items.find((i) => i.car)?.car;
  const home = items.find((i) => i.home)?.home;
  const thing = car
    ? (car.registration ?? `${car.make} ${car.model}`)
    : (home?.addressLine1 ?? "your home");
  const amount =
    plan === "annual"
      ? `${formatPounds(written.amountPence)} paid annually`
      : `${formatPounds(written.amountPence)} paid today, then 11 monthly payments of ${formatPounds(written.monthly)}`;
  const jobId = await queueEmail(
    tx,
    {
      to: customer.email,
      template: "renewal_confirmed",
      params: {
        name: customer.firstName,
        thing,
        policyReference: written.bought.map((p) => p.reference).join(", "),
        startsOn: longDay(startsOn),
        amount,
        url: policyUrl(written.bought[0]!.reference),
        // Only a car has a certificate
        hasCertificate: car ? "yes" : "no",
      },
    },
    now,
  );
  return { status: "renewed", policyIds: written.bought.map((p) => p.id), jobId };
}
