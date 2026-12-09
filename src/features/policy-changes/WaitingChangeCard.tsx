import { useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { longDay } from "#/features/account/overview-model";
import type { ChangeForReview } from "#/server/data/policies";

import { STALE_NOTICE } from "./copy";
import type { Done, Priced } from "./ChangeDialog";

// A change sent for review, on the policy page above "Make a change" (6.11b, decisions 4, 5, 10
// and 12; Figma 386:22020 to 386:23051): waiting with Withdraw, approved with Confirm change,
// declined with its reason, or withdrawn because the policy changed. Dismiss is this browser's
// own: a declined or stale card is a notice, not a task.

const ConfirmApprovedDialog = lazy(() =>
  import("./ConfirmApprovedDialog").then((m) => ({ default: m.ConfirmApprovedDialog })),
);

const dismissKey = (id: string) => `kerb.change-review.dismissed.${id}`;

function wasDismissed(id: string): boolean {
  try {
    return window.localStorage.getItem(dismissKey(id)) === "1";
  } catch {
    return false;
  }
}

export function WaitingChangeCard({
  review,
  reference,
  onApplied,
}: {
  review: ChangeForReview;
  reference: string;
  onApplied: (done: Done, priced: Priced) => void;
}) {
  const router = useRouter();
  const [dismissed, setDismissed] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const notice = review.status === "declined" || review.status === "stale";
  // Read after mounting: the server can't know what this browser dismissed
  useEffect(() => {
    if (notice) setDismissed(wasDismissed(review.id));
  }, [notice, review.id]);

  function dismiss() {
    try {
      window.localStorage.setItem(dismissKey(review.id), "1");
    } catch {
      // Private window: it goes for this visit only
    }
    setDismissed(true);
  }

  async function withdraw() {
    setWithdrawing(true);
    try {
      // Loaded on click, so the page itself doesn't carry the change dialogs' server code
      const { withdrawMyChangeFn } = await import("./server");
      await withdrawMyChangeFn({ data: { input: { changeId: review.id } } });
      await router.invalidate();
    } finally {
      setWithdrawing(false);
    }
  }

  if (notice && dismissed) return null;
  const sent = `${review.summary} · sent ${longDay(review.sentOn)}`;

  if (review.status === "referred") {
    return (
      <Alert
        tone="info"
        title="Change waiting for review"
        className="pc-review"
        action={
          <Button
            variant="secondary"
            size="sm"
            loading={withdrawing}
            onClick={() => void withdraw()}
          >
            Withdraw
          </Button>
        }
      >
        <p>{sent}. We’ll email you when it’s been reviewed.</p>
      </Alert>
    );
  }
  if (review.status === "approved") {
    return (
      <>
        <Alert
          tone="success"
          title="Your change is approved"
          className="pc-review"
          action={
            <>
              <Button variant="primary" size="sm" onClick={() => setConfirming(true)}>
                Confirm change
              </Button>
              <Button
                variant="ghost"
                size="sm"
                loading={withdrawing}
                onClick={() => void withdraw()}
              >
                Withdraw
              </Button>
            </>
          }
        >
          <p>
            {review.summary}
            {review.confirmBy ? ` · confirm by ${longDay(review.confirmBy)}` : ""}.
          </p>
        </Alert>
        {confirming ? (
          <Suspense fallback={null}>
            <ConfirmApprovedDialog
              review={review}
              reference={reference}
              onClose={() => setConfirming(false)}
              onApplied={(done, priced) => {
                setConfirming(false);
                onApplied(done, priced);
              }}
            />
          </Suspense>
        ) : null}
      </>
    );
  }
  if (review.status === "declined") {
    return (
      <Alert
        tone="warning"
        title="We can’t make this change"
        className="pc-review"
        action={
          <Button variant="secondary" size="sm" onClick={dismiss}>
            Dismiss
          </Button>
        }
      >
        <p>
          {review.summary}. {review.reasonLine ? `${review.reasonLine}.` : ""}
        </p>
      </Alert>
    );
  }
  return (
    <Alert
      tone="info"
      title="Your change for review was withdrawn"
      className="pc-review"
      action={
        <Button variant="secondary" size="sm" onClick={dismiss}>
          Dismiss
        </Button>
      }
    >
      <p>{STALE_NOTICE}</p>
    </Alert>
  );
}
