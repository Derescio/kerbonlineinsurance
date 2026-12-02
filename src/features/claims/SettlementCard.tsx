import { Card } from "#/components/display/Card";
import { formatPounds } from "#/features/rating/money";
import type { SettlementView } from "#/server/data/claims";

import { isoLongDate, longDate } from "./claim-page-model";

// The settlement (6.6, decision 7; Figma 304:4999, 304:5023): approved, minus the excess, then the
// payout and where it went. Shown only once a settlement row exists.

export function SettlementCard({ settlement }: { settlement: SettlementView }) {
  const paid = settlement.status === "paid" && settlement.paidAt;
  return (
    <Card as="section" variant="outline" aria-labelledby="claim-settlement" className="claim__card">
      <h2 id="claim-settlement" className="claims__h3 claim__card-title">
        Settlement
      </h2>
      <dl className="claims__rows">
        <div className="claims__row">
          <dt>Approved amount</dt>
          <dd>{formatPounds(settlement.approvedPence)}</dd>
        </div>
        <div className="claims__row">
          <dt>Your excess</dt>
          <dd>−{formatPounds(settlement.excessPence)}</dd>
        </div>
      </dl>
      <div className="claim__payout">
        <span className="claims__muted">Your payout</span>
        <strong className="claim__payout-amount">{formatPounds(settlement.payoutPence)}</strong>
      </div>
      <p className="claim__small">
        Paid to {settlement.payeeName} ····{settlement.accountLast4}
      </p>
      <p className="claim__when">
        {paid
          ? `Paid on ${longDate(settlement.paidAt!)}`
          : `Expected by ${isoLongDate(settlement.expectedOn)}`}
      </p>
      <p className="claim__small">Your excess is taken off the approved amount.</p>
    </Card>
  );
}
