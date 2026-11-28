import { CANT_CHANGE_ONLINE } from "#/features/policy-changes/copy";
import type { CancellationChange } from "#/features/policy-changes/request";
import { paidForPolicyPence, type StoredPolicy } from "#/server/data/policy-change-rows";
import { getRatingTables } from "#/server/data/reference";
import type { Tx } from "#/server/db/tx";

import {
  cancellationLine,
  cancellationQuote,
  type CancellationFacts,
  type CancellationQuote,
} from "./cancellation";
import { cancellationRefusal } from "./eligibility";
import { currentYearPence } from "./price";

// Cancelling a policy (6.3d): quoted from the policy's rows when it's priced, again when it's
// confirmed, and again when the daily job applies it.

export interface QuotedCancellation {
  facts: CancellationFacts;
  quote: CancellationQuote;
  line: string;
}

/** The cancellation's facts, read under the policy's lock */
async function factsFor(tx: Tx, stored: StoredPolicy, today: string) {
  const tables = await getRatingTables(tx, stored.ratingVersionId);
  const priceAfterPence = currentYearPence(stored, tables, today);
  if (priceAfterPence === null) return null;
  const facts: CancellationFacts = {
    purchasedOn: stored.purchasedOn,
    startsOn: stored.policy.startsOn,
    endsOn: stored.policy.endsOn,
    plan: stored.quote.paymentPlan === "monthly" ? "monthly" : "annual",
    priceAfterPence,
    paidPence: await paidForPolicyPence(tx, stored, priceAfterPence),
    hasClaim: stored.hasClaim,
    instalments: stored.instalments,
  };
  return facts;
}

/** Whether, and on what terms, the policy can be cancelled as asked today */
export async function quoteCancellation(
  tx: Tx,
  stored: StoredPolicy,
  change: CancellationChange,
  today: string,
): Promise<QuotedCancellation | { refused: string }> {
  const refusal = cancellationRefusal(stored, today);
  if (refusal) return { refused: refusal };
  const facts = await factsFor(tx, stored, today);
  if (!facts) return { refused: CANT_CHANGE_ONLINE };
  const quote = cancellationQuote(facts, change.endsOn, today);
  if ("refused" in quote) return quote;
  return { facts, quote, line: cancellationLine(facts, quote) };
}
