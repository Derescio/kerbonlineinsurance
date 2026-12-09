import { useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { useToast } from "#/components/feedback/Toaster";
import type { ConfirmChangeResult, PriceChangeResult } from "#/server/policy-changes/writes";

import { APPLIES_FROM_TODAY, SENT_FOR_REVIEW } from "./copy";
import {
  abandonMyPolicyChangeFn,
  confirmMyPolicyChangeFn,
  sendMyChangeForReviewFn,
} from "./server";
import { PRICE_FAILED, useChangePrice } from "./use-change-price";

// The frame of every "Make a change" dialog (Figma 183:3955, 183:4072, 183:4168): the fields, the
// price line once the form is whole, then Back and Confirm. A dearer annual change shows Stripe's
// embedded Checkout for the top-up in the dialog; the change applies when it's paid.

const StripeCheckout = lazy(() =>
  import("#/features/quote/StripeCheckout").then((m) => ({ default: m.StripeCheckout })),
);

export type Priced = Extract<PriceChangeResult, { status: "priced" }>;
/** A confirmed change: made now, or (a cancellation, 6.3d) waiting for its day */
export type Done = Extract<ConfirmChangeResult, { status: "applied" | "scheduled" }>;

/** A cover change's levels and add-ons, from the last answer that had them */
export type CoverOptions = Pick<Priced, "levels" | "addons">;

export function ChangeDialog({
  open,
  onClose,
  title,
  reference,
  change,
  confirmLabel = "Confirm change",
  backLabel = "Back",
  danger = false,
  ready = true,
  onApplied,
  children,
  fields,
  price: showPrice,
  pricingLabel = "Working out your price…",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  reference: string;
  /** The whole change, or null while the form is incomplete */
  change: unknown;
  confirmLabel?: string;
  backLabel?: string;
  danger?: boolean;
  /** False while the form still needs an answer the price doesn't (Cancel policy's reason) */
  ready?: boolean;
  onApplied: (done: Done, priced: Priced) => void;
  /** Shows the priced answer in place of the price line and "applies from today" */
  price?: (priced: Priced) => ReactNode;
  /** What the box says while the price is worked out */
  pricingLabel?: string;
  children?: ReactNode;
  /**
   * Fields that need the price's options (Change cover's levels and add-ons). They get the last
   * answer's, kept while the next one is worked out, so nothing in the form unmounts mid-edit.
   */
  fields?: (options: CoverOptions | null) => ReactNode;
}) {
  const [retry, setRetry] = useState(0);
  const price = useChangePrice(reference, open ? change : null, retry);
  const [confirming, setConfirming] = useState(false);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const priced = price.state === "done" && price.result.status === "priced" ? price.result : null;
  // Only the change itself is referred (6.11b, decision 1): it can be sent for review
  const review = price.state === "done" && price.result.status === "review" ? price.result : null;
  // An approved change that needs checking again (a rule the handler didn't see) can't be sent
  // from here: its approval is gone, and the change is made again from "Make a change"
  const approvedMode =
    typeof change === "object" && change !== null && "approvedChangeId" in change;
  const [sending, setSending] = useState(false);
  const toast = useToast();
  const router = useRouter();
  const [options, setOptions] = useState<CoverOptions | null>(null);
  const answer = price.state === "done" ? price.result : null;
  useEffect(() => {
    if (answer && answer.status !== "refused" && answer.status !== "review") {
      setOptions({ levels: answer.levels, addons: answer.addons });
    }
  }, [answer]);
  // A refusal belongs to the change it was for
  const changeKey = JSON.stringify(change ?? null);
  useEffect(() => setRefusal(null), [changeKey]);

  function close() {
    // A top-up that's open can't be paid once the dialog's gone
    if (clientSecret && priced) {
      void abandonMyPolicyChangeFn({ data: { input: { changeId: priced.changeId } } });
    }
    setClientSecret(null);
    setRefusal(null);
    onClose();
  }

  async function confirm() {
    if (!priced) return;
    setConfirming(true);
    setRefusal(null);
    try {
      const answer = await confirmMyPolicyChangeFn({
        data: { input: { changeId: priced.changeId }, idempotencyKey: crypto.randomUUID() },
      });
      if (!answer.ok) {
        setRefusal(answer.error.message);
      } else if (answer.data.status === "applied" || answer.data.status === "scheduled") {
        onApplied(answer.data, priced);
      } else if (answer.data.status === "pay") {
        setClientSecret(answer.data.clientSecret);
      } else {
        setRefusal(
          answer.data.priceLine
            ? `${answer.data.message}. ${answer.data.priceLine}.`
            : answer.data.message,
        );
        // A new price for the same change, so Confirm sends the new one
        setRetry((n) => n + 1);
      }
    } catch {
      setRefusal(PRICE_FAILED);
    } finally {
      setConfirming(false);
    }
  }

  async function sendForReview() {
    setSending(true);
    setRefusal(null);
    try {
      const answer = await sendMyChangeForReviewFn({
        data: { input: { reference, change }, idempotencyKey: crypto.randomUUID() },
      });
      if (!answer.ok) setRefusal(answer.error.message);
      else if (answer.data.status === "refused") setRefusal(answer.data.message);
      else {
        onClose();
        toast({ tone: "success", title: SENT_FOR_REVIEW });
        void router.invalidate();
      }
    } catch {
      setRefusal(PRICE_FAILED);
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      actions={
        clientSecret ? null : (
          <>
            <Button variant="ghost" onClick={close}>
              {backLabel}
            </Button>
            {review && !approvedMode ? (
              <Button variant="primary" loading={sending} onClick={() => void sendForReview()}>
                Send for review
              </Button>
            ) : (
              <Button
                variant={danger ? "danger" : "primary"}
                disabled={!priced || !ready}
                loading={confirming}
                onClick={() => void confirm()}
              >
                {confirmLabel}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="pc-dialog">
        {clientSecret ? (
          <Suspense fallback={<p className="pc-note">Loading the payment form…</p>}>
            <StripeCheckout clientSecret={clientSecret} />
          </Suspense>
        ) : (
          <>
            {children}
            {fields?.(options)}
            <PriceArea
              price={price}
              show={showPrice}
              pricingLabel={pricingLabel}
              approvedMode={approvedMode}
            />
            {refusal ? (
              <Alert tone="warning" announce>
                <p>{refusal}</p>
              </Alert>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}

function PriceArea({
  price,
  show,
  pricingLabel,
  approvedMode = false,
}: {
  price: ReturnType<typeof useChangePrice>;
  show?: (priced: Priced) => ReactNode;
  pricingLabel: string;
  approvedMode?: boolean;
}) {
  // A box where the price will be, so the dialog doesn't jump when it arrives
  if (price.state === "pricing") {
    return (
      <div className="pc-pricing" role="status">
        <span className="kb-spinner" aria-hidden="true" />
        <span>{pricingLabel}</span>
      </div>
    );
  }
  if (price.state === "error") {
    return (
      <Alert tone="danger" announce>
        <p>{price.message}</p>
      </Alert>
    );
  }
  if (price.state !== "done") return null;
  const { result } = price;
  if (result.status === "unchanged") return null;
  if (result.status === "review") {
    return (
      <Alert tone="info" title={result.message} announce>
        <p>{result.reasonLine}.</p>
        <p>
          {approvedMode
            ? "Something has changed since it was approved. Make the change again from “Make a change” to send it for review."
            : "Send it for review and we’ll email you when it’s been reviewed."}
        </p>
      </Alert>
    );
  }
  if (result.status === "refused") {
    return (
      <Alert tone="warning" announce>
        <p>{result.message}</p>
      </Alert>
    );
  }
  if (show) return <>{show(result)}</>;
  return (
    <>
      <Alert
        tone={result.settlement === "refund" || result.amountPence < 0 ? "success" : "info"}
        title={result.priceLine}
        announce
      >
        <p>{APPLIES_FROM_TODAY}</p>
      </Alert>
      {result.homeWarning ? (
        <Alert tone="warning">
          <p>{result.homeWarning}</p>
        </Alert>
      ) : null}
    </>
  );
}
