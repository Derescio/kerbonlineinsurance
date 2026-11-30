import { lazy, Suspense, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { Input } from "#/components/forms/Input";
import { Radio } from "#/components/forms/Radio";
import { RadioGroup } from "#/components/forms/RadioGroup";
import { longDay } from "#/features/account/overview-model";
import { formatPounds } from "#/features/rating/money";
import type { PolicyDetail, PolicyRenewal } from "#/server/data/policies";

import {
  coverEndsOn,
  EMAIL_BEFORE,
  optedOutToast,
  perLabel,
  SAVED_TOAST,
  sendsPriceOn,
  takesOn,
} from "./copy";

// Review renewal (6.3e, decision 7; Figma 06 Dialog – Review renewal 183:4336): this year beside
// next with the reason, a car's estimated mileage, and Renew automatically or Don't renew. Before
// next year is priced, only the choice and the day the price comes (not drawn; the frame's parts).
// Figma draws the mileage as a select; the quote journey asks for a number, so this does too.

const StripeCheckout = lazy(() =>
  import("#/features/quote/StripeCheckout").then((m) => ({ default: m.StripeCheckout })),
);

type Reviewable = Extract<NonNullable<PolicyRenewal>, { stage: "early" | "offered" }>;

const MILES = /^\d+$/;

export function ReviewRenewalDialog({
  policy,
  renewal,
  onClose,
  onSaved,
}: {
  policy: PolicyDetail;
  renewal: Reviewable;
  onClose: () => void;
  /** With the toast to show; resolves once the page has the saved figures */
  onSaved: (toast: string) => void | Promise<void>;
}) {
  const [autoRenew, setAutoRenew] = useState(renewal.autoRenew);
  const offered = renewal.stage === "offered" ? renewal : null;
  const withMileage = offered !== null && offered.annualMileage !== null;
  const [miles, setMiles] = useState(offered?.annualMileage?.toString() ?? "");
  const [milesError, setMilesError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    let annualMileage: number | undefined;
    if (withMileage) {
      const value = miles.replace(/,/g, "").trim();
      const n = Number(value);
      if (!MILES.test(value) || n < 1) {
        setMilesError("Enter the annual mileage in whole miles.");
        return;
      }
      if (n > 100_000) {
        setMilesError("Enter a mileage up to 100,000.");
        return;
      }
      annualMileage = n;
    }
    setMilesError(null);
    setRefusal(null);
    setSaving(true);
    try {
      const { saveMyRenewalFn } = await import("./server");
      const answer = await saveMyRenewalFn({
        data: {
          input: {
            reference: policy.reference,
            autoRenew,
            ...(annualMileage !== undefined ? { annualMileage } : {}),
          },
        },
      });
      if (!answer.ok) {
        setRefusal(answer.error.message);
        return;
      }
      await onSaved(autoRenew ? SAVED_TOAST : optedOutToast(longDay(renewal.endsOn)));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Review renewal"
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Back
          </Button>
          <Button loading={saving} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="pc-dialog">
        {offered ? (
          <>
            <div className="rn-boxes">
              <div className="rn-box">
                <p className="rn-box__label">This year</p>
                <p className="rn-box__value">
                  {perLabel(formatPounds(offered.thisYear.pence), offered.thisYear.per)}
                </p>
              </div>
              <div className="rn-box">
                <p className="rn-box__label">From {longDay(offered.next.from)}</p>
                <p className="rn-box__value">
                  {perLabel(formatPounds(offered.next.pence), offered.next.per)}
                </p>
              </div>
            </div>
            <p className="rn-reason">{offered.reason}</p>
            {withMileage ? (
              <Input
                label="Estimated miles next year"
                inputMode="numeric"
                suffix="miles"
                value={miles}
                error={milesError ?? undefined}
                onChange={(e) => setMiles(e.target.value)}
              />
            ) : null}
          </>
        ) : renewal.stage === "early" ? (
          <p className="rn-reason">{sendsPriceOn(longDay(renewal.offerFrom))}</p>
        ) : null}
        <RadioGroup legend="Your renewal" className="rn-choice">
          <Radio
            name="renewal"
            label="Renew automatically"
            description={
              offered
                ? takesOn(formatPounds(offered.next.pence), longDay(offered.paymentDay))
                : EMAIL_BEFORE
            }
            checked={autoRenew}
            onChange={() => setAutoRenew(true)}
          />
          <Radio
            name="renewal"
            label="Don’t renew"
            description={coverEndsOn(longDay(renewal.endsOn))}
            checked={!autoRenew}
            onChange={() => setAutoRenew(false)}
          />
        </RadioGroup>
        {refusal ? (
          <Alert tone="warning" announce>
            <p>{refusal}</p>
          </Alert>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Pay to renew (6.3e, decision 6): Stripe's embedded form for the renewal that wasn't taken */
export function PayToRenewDialog({
  clientSecret,
  onClose,
}: {
  clientSecret: string;
  onClose: () => void;
}) {
  return (
    <Dialog open onClose={onClose} title="Pay to renew">
      <div className="pc-dialog">
        <Suspense fallback={<p className="pc-note">Loading the payment form…</p>}>
          <StripeCheckout clientSecret={clientSecret} />
        </Suspense>
      </div>
    </Dialog>
  );
}
