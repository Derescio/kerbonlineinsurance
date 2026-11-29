import { CANT_CHANGE_ONLINE } from "#/features/policy-changes/copy";
import { addDays, daysBetween } from "#/features/policy-changes/money";
import { shortDay } from "#/features/account/overview-model";

// What cancelling costs and which days it can end on (6.3d, decisions 2 to 4). Days are London ISO
// days; `endsOn` is the last day of cover, inclusive, as policies.ends_on is. Pure: the caller reads
// the facts from the policy's rows.

const COOLING_OFF_DAYS = 14;

/** The last day of the cooling-off period: the 14th day after the purchase day */
export function coolingOffLastDay(purchasedOn: string): string {
  return addDays(purchasedOn, COOLING_OFF_DAYS);
}

/**
 * The days a monthly policy can end on: each month already paid for or still to come ends the day
 * before its instalment is due (from today on), then the policy's own end. Ascending; the first is
 * the day the payments made so far cover it to.
 */
export function monthlyEndDays(
  instalments: { dueOn: string; status: string }[],
  today: string,
  policyEndsOn: string,
): string[] {
  const days = instalments
    .filter((i) => i.status === "scheduled")
    .map((i) => addDays(i.dueOn, -1))
    .filter((day) => day >= today && day < policyEndsOn);
  return [...new Set([...days, policyEndsOn])].sort();
}

export interface CancellationFacts {
  /** The London day the policy was bought */
  purchasedOn: string;
  startsOn: string;
  endsOn: string;
  plan: "annual" | "monthly";
  /** The policy's own money for a year today, with IPT */
  priceAfterPence: number;
  /** Everything paid for the policy, less refunds made (its share in a bundle) */
  paidPence: number;
  /** Any claim on the policy other than a draft */
  hasClaim: boolean;
  instalments: { dueOn: string; status: string }[];
}

export type CancellationQuote = {
  coolingOff: boolean;
  /** The last day of cover */
  endsOn: string;
  /** A monthly policy's days to choose from; null when the day is free (annual) or fixed */
  endDays: string[] | null;
  refundPence: number;
  /** The days of the term after the last day of cover */
  unusedDays: number;
};

/**
 * `applying`: the daily job, on a day that was checked when it was confirmed. A monthly end day is
 * kept even once the instalment after it has been taken or failed, so the job never refuses it.
 */
export function cancellationQuote(
  facts: CancellationFacts,
  wantedEndsOn: string,
  today: string,
  { applying = false }: { applying?: boolean } = {},
): CancellationQuote | { refused: string } {
  const unused = (endsOn: string) => Math.max(0, daysBetween(endsOn, facts.endsOn));
  // Never more than was paid: the year is re-rated today, and may cost more than it was bought for
  const refund = (pence: number) => (facts.hasClaim ? 0 : Math.min(pence, facts.paidPence));

  // Cooling-off, or not started yet: it ends today with everything back (decisions 2 and 3)
  if (today <= coolingOffLastDay(facts.purchasedOn) || today < facts.startsOn) {
    return {
      coolingOff: true,
      endsOn: today,
      endDays: null,
      refundPence: refund(facts.paidPence),
      unusedDays: unused(today),
    };
  }

  if (facts.plan === "monthly") {
    const endDays = monthlyEndDays(facts.instalments, today, facts.endsOn);
    if (!applying && !endDays.includes(wantedEndsOn)) return { refused: CANT_CHANGE_ONLINE };
    return {
      coolingOff: false,
      endsOn: wantedEndsOn,
      endDays,
      refundPence: 0,
      unusedDays: unused(wantedEndsOn),
    };
  }

  if (wantedEndsOn < today || wantedEndsOn > facts.endsOn) return { refused: CANT_CHANGE_ONLINE };
  const termDays = daysBetween(facts.startsOn, facts.endsOn) + 1;
  const unusedDays = unused(wantedEndsOn);
  return {
    coolingOff: false,
    endsOn: wantedEndsOn,
    endDays: null,
    refundPence: refund(Math.round((facts.priceAfterPence * unusedDays) / termDays)),
    unusedDays,
  };
}

/** The dialog's line under "Refund for unused cover" (6.3d, the box's four lines) */
export function cancellationLine(facts: CancellationFacts, quote: CancellationQuote): string {
  if (facts.hasClaim) return "There's no refund because a claim has been made on this policy.";
  if (quote.coolingOff) {
    return "You're in your 14-day cooling-off period, so we'll refund everything you've paid.";
  }
  if (facts.plan === "monthly") {
    // The instalment that pays for the month the cover ends in
    const last = facts.instalments.filter((i) => i.dueOn <= quote.endsOn).at(-1)?.dueOn;
    return last
      ? `You pay monthly, so your last payment on ${shortDay(last)} covers you until ${shortDay(quote.endsOn)}.`
      : `You pay monthly, so you're covered until ${shortDay(quote.endsOn)}.`;
  }
  return `For the ${quote.unusedDays} ${quote.unusedDays === 1 ? "day" : "days"} after your cover ends.`;
}
