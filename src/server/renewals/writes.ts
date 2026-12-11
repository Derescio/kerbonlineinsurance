import { z } from "zod";

import { errors as driverErrors } from "#/features/quote/schemas/driver-steps";
import { whole } from "#/features/quote/schemas/fields";
import { todayIso } from "#/features/quote/schemas/dates";
import { NOTHING_TO_PAY, RENEWAL_LOCKED, RENEWAL_UNAVAILABLE } from "#/features/renewals/copy";
import type { WriteResult } from "#/lib/validation";
import { audit } from "#/server/audit/audit";
import type { Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { checkoutDb } from "#/server/data/checkout-rows";
import { defineWrite, rejected, type DataWrite, type WriteEnvelope } from "#/server/data/define";
import { policyReference } from "#/server/data/policies";
import { loadPolicyForChange, myPolicyId } from "#/server/data/policy-change-rows";
import {
  autoRenewOf,
  renewalItemFor,
  renewalMileage,
  renewalOwner,
  setAutoRenew,
} from "#/server/data/renewal-rows";
import { withTx } from "#/server/db/tx";
import type { JobDeps } from "#/server/jobs/types";
import { getStripe, type StripeClient } from "#/server/payments/stripe";

import { completeRenewalCheckout, renewalQuoteOf, startRenewalCheckout } from "./checkout";
import { repriceRenewal } from "./offer";
import { renewalStage } from "./renewal";

// Review renewal's writes (6.3e, decisions 6 and 7): save the customer's choice (auto-renew, and a
// car's mileage for next year, which re-prices the renewal), and Pay to renew when the renewal
// couldn't be charged. Each is built per call, so a test can pass the clock and Stripe client.

export interface RenewalDeps {
  now?: Date;
  stripe?: StripeClient;
  jobs?: JobDeps;
}

const saveInput = z.object({
  reference: policyReference,
  autoRenew: z.boolean(),
  annualMileage: z.optional(
    whole(driverErrors.annualMileage, 1, 100_000, driverErrors.annualMileageMax),
  ),
});

async function save(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: RenewalDeps = {},
): Promise<WriteResult<{ status: "saved" }>> {
  const now = deps.now ?? new Date();
  const write = defineWrite<z.infer<typeof saveInput>, { status: "saved" }>(
    saveInput,
    {},
    async (actor, input, tx) => {
      if (!actor.customerId) throw new AuthzError("NOT_FOUND");
      const policyId = await myPolicyId(tx, input.reference, actor.customerId);
      const stored = policyId ? await loadPolicyForChange(tx, policyId) : null;
      if (!stored) throw new AuthzError("NOT_FOUND");
      if (
        stored.policy.status !== "active" ||
        stored.scheduledCancellation ||
        stored.failedInstalments > 0
      ) {
        return rejected(RENEWAL_UNAVAILABLE);
      }
      const item = await renewalItemFor(tx, stored.policy.id);
      if (item && item.quoteStatus !== "renewal_offered") return rejected(RENEWAL_LOCKED);
      // Once the payment day comes the renewal is being taken: it can't be changed any more
      const stage = renewalStage(stored.policy.endsOn, todayIso(now));
      if (item && (stage === "charge" || stage === "ended")) return rejected(RENEWAL_LOCKED);
      if (!item && stage === "ended") return rejected(RENEWAL_UNAVAILABLE);

      const beforeAutoRenew = await autoRenewOf(tx, stored.policy.id);
      const beforeMileage = item ? await renewalMileage(tx, item.itemId) : null;
      // Mileage is next year's car estimate, given once the renewal is priced
      const mileage =
        stored.product === "car" && item && input.annualMileage !== undefined
          ? input.annualMileage
          : undefined;
      const changedMileage = mileage !== undefined && mileage !== beforeMileage;
      if (input.autoRenew === beforeAutoRenew && !changedMileage) return { status: "saved" };

      await setAutoRenew(tx, stored.policy.id, input.autoRenew);
      await audit(tx, {
        actor,
        action: "policy.renewal_updated",
        entityId: stored.policy.id,
        changes: {
          before: {
            autoRenew: beforeAutoRenew,
            ...(changedMileage ? { annualMileage: beforeMileage } : {}),
          },
          after: {
            autoRenew: input.autoRenew,
            ...(changedMileage ? { annualMileage: mileage } : {}),
          },
        },
      });
      // A new mileage prices next year again; a new choice re-groups a bundle's renewal
      if (item) {
        await repriceRenewal(
          tx,
          stored.policy.id,
          now,
          changedMileage ? { annualMileage: mileage } : {},
        );
      }
      return { status: "saved" };
    },
  );
  return write(actor, raw, ctx);
}

const payInput = z.object({ reference: policyReference });

async function pay(
  actor: Actor | null,
  raw: WriteEnvelope,
  ctx: { headers: Headers },
  deps: RenewalDeps = {},
): Promise<WriteResult<{ clientSecret: string }>> {
  const now = deps.now ?? new Date();
  const write = defineWrite<z.infer<typeof payInput>, { clientSecret: string }>(
    payInput,
    {},
    async (actor, { reference }, tx) => {
      if (!actor.customerId) throw new AuthzError("NOT_FOUND");
      const policyId = await myPolicyId(tx, reference, actor.customerId);
      if (!policyId) throw new AuthzError("NOT_FOUND");
      const item = await renewalItemFor(tx, policyId);
      if (!item || item.quoteStatus !== "renewal_offered") return rejected(NOTHING_TO_PAY);
      const started = await startRenewalCheckout(
        tx,
        { quoteId: item.quoteId, customerId: actor.customerId, reference, now },
        deps.stripe ?? getStripe(),
      );
      return started ?? rejected(NOTHING_TO_PAY);
    },
  );
  return write(actor, raw, ctx);
}

/**
 * Back on the policy page from Pay to renew: turns the paid session into next year's policy, as
 * checkout.session.completed would. Only the customer's own renewal's session.
 */
export async function checkMyRenewal(
  actor: Actor | null,
  raw: unknown,
  deps: RenewalDeps = {},
): Promise<{ status: string }> {
  if (!actor?.customerId) throw new AuthzError("NOT_FOUND");
  const parsed = z.object({ sessionId: z.string().min(1).max(255) }).safeParse(raw);
  if (!parsed.success) throw new AuthzError("NOT_FOUND");
  const stripe = deps.stripe ?? getStripe();
  const session = await stripe.checkout.sessions.retrieve(parsed.data.sessionId);
  const quoteId = renewalQuoteOf(session as { metadata?: Record<string, string> | null });
  if (!quoteId) throw new AuthzError("NOT_FOUND");
  const owner = await withTx(checkoutDb(), (tx) => renewalOwner(tx, quoteId));
  if (owner?.customerId !== actor.customerId) throw new AuthzError("NOT_FOUND");
  const status = await completeRenewalCheckout(parsed.data.sessionId, {
    stripe,
    now: deps.now ?? new Date(),
    jobs: deps.jobs,
  });
  return { status };
}

const asWrite = <F>(fn: F) =>
  Object.assign(fn as F & object, { access: "signed_in" as const, kind: "write" as const });

export const saveMyRenewal: DataWrite<{ status: "saved" }> & typeof save = asWrite(save);
export const payMyRenewal: DataWrite<{ clientSecret: string }> & typeof pay = asWrite(pay);
