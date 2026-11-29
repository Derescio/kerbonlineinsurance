import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Alert } from "#/components/feedback/Alert";
import { Input } from "#/components/forms/Input";
import { Select } from "#/components/forms/Select";
import { longDay } from "#/features/account/overview-model";
import { formatPounds } from "#/features/rating/money";
import type { PolicyDetail } from "#/server/data/policies";
import { CANCELLATION_REASONS, type CancellationReason } from "#/server/db/schema/values";

import { ChangeDialog, type Done, type Priced } from "./ChangeDialog";
import {
  CANCEL_CAR_WARNING,
  CANCEL_CAR_WARNING_TITLE,
  CANCEL_HOME_NOTE,
  cancelledToast,
  OWED_BEFORE_CANCEL,
  scheduledToast,
} from "./copy";

// Cancel policy (6.3d; Figma 07 Dialog – Cancel policy 183:4409): a reason, the last day of cover
// and the refund, priced when it opens and again on each answer. Monthly ends only on a day a
// payment covers it to; cooling-off ends today. Not drawn for a home, cooling-off or an owed
// payment: those follow the frame with the same parts (spec decisions 3, 9 and 14).

const REASON_LABELS: Record<Exclude<CancellationReason, "sold_or_moved">, string> = {
  cheaper_elsewhere: "I found cheaper cover",
  no_longer_needed: "I don't need it any more",
  unhappy: "I'm not happy with Kerb",
  other: "Something else",
};

const reasonOptions = (product: string) =>
  CANCELLATION_REASONS.map((reason) => ({
    value: reason,
    label:
      reason === "sold_or_moved"
        ? product === "home"
          ? "I'm moving house"
          : "I've sold the car"
        : REASON_LABELS[reason],
  }));

export function CancelPolicyDialog({
  policy,
  today,
  onClose,
  onApplied,
}: {
  policy: PolicyDetail;
  today: string;
  onClose: () => void;
  onApplied: (toast?: string) => void;
}) {
  const { owed, coolingOff, endDays } = policy.changes;
  const [reason, setReason] = useState<CancellationReason | "">("");
  const [endsOn, setEndsOn] = useState(endDays?.[0] ?? today);
  // Priced as soon as it opens, so the refund shows first; the reason Confirm sends is the one
  // chosen, since Cancel policy waits for it and choosing one prices again
  const change = owed
    ? null
    : { kind: "cancellation", reason: reason || "other", endsOn: coolingOff ? today : endsOn };

  function done(result: Done, priced: Priced | null) {
    if (result.status === "scheduled") {
      onApplied(scheduledToast(longDay(result.endsOn)));
    } else {
      onApplied(cancelledToast(priced?.amountPence ?? 0));
    }
  }

  return (
    <ChangeDialog
      open
      onClose={onClose}
      onApplied={done}
      title="Cancel policy"
      reference={policy.reference}
      change={change}
      confirmLabel="Cancel policy"
      backLabel="Keep my policy"
      danger
      ready={reason !== ""}
      price={(priced) => <RefundBox priced={priced} />}
      pricingLabel="Working out your refund…"
    >
      {policy.product === "home" ? (
        <Alert tone="info">
          <p>{CANCEL_HOME_NOTE}</p>
        </Alert>
      ) : (
        <Alert tone="warning" title={CANCEL_CAR_WARNING_TITLE}>
          <p>{CANCEL_CAR_WARNING}</p>
        </Alert>
      )}
      {owed ? (
        <Alert tone="warning">
          <p>{OWED_BEFORE_CANCEL}</p>
          {/* A full page load, never a preload: /account/billing makes a Stripe portal session */}
          <Link to="/account/billing" reloadDocument className="pd__stat-link">
            Manage payments
          </Link>
        </Alert>
      ) : (
        <>
          <Select
            label="Why are you cancelling?"
            placeholder="Choose a reason"
            options={reasonOptions(policy.product)}
            value={reason}
            onChange={(e) => setReason(e.target.value as CancellationReason)}
          />
          {coolingOff ? (
            <div className="pc-fixed" role="group" aria-labelledby="cancel-ends-label">
              <p id="cancel-ends-label" className="pc-fixed__label">
                End my cover on
              </p>
              <p className="pc-fixed__value">{longDay(today)}</p>
            </div>
          ) : endDays ? (
            <Select
              label="End my cover on"
              options={endDays.map((day) => ({ value: day, label: longDay(day) }))}
              value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
            />
          ) : (
            <Input
              label="End my cover on"
              type="date"
              min={today}
              max={policy.endsOn}
              value={endsOn}
              onChange={(e) => e.target.value && setEndsOn(e.target.value)}
            />
          )}
        </>
      )}
    </ChangeDialog>
  );
}

/** Figma's grey box: the refund, and why it's that much */
function RefundBox({ priced }: { priced: Priced }) {
  return (
    <div className="pc-refund" role="status">
      <div className="pc-refund__head">
        <p className="pc-refund__title">Refund for unused cover</p>
        <p className="pc-refund__amount">{formatPounds(priced.amountPence)}</p>
      </div>
      <p className="pc-refund__line">{priced.priceLine}</p>
    </div>
  );
}
