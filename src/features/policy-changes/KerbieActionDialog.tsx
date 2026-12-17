import { useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Dialog } from "#/components/feedback/Dialog";
import { CARD_COPY } from "#/features/kerbie/ConfirmCard";
import type { ActionResult } from "#/features/kerbie/display";

// Paying for a change Kerbie proposed (7.5, decision 10): the confirm card's "Continue to payment"
// opens the policy page with ?kerbie=<action>. Opening this confirms the action, which starts the
// top-up, and shows Stripe's embedded Checkout as the change dialogs do. Closing mid-payment drops
// the change, as theirs does. An action that isn't this customer's closes without a word.

const StripeCheckout = lazy(() =>
  import("#/features/quote/StripeCheckout").then((m) => ({ default: m.StripeCheckout })),
);

export interface KerbieActionDialogProps {
  actionId: string;
  onClose: () => void;
  /** Tests: the server calls */
  decide?: (
    actionId: string,
    idempotencyKey: string,
  ) => Promise<{ ok: true; data: ActionResult } | { ok: false; error: { message: string } }>;
  abandon?: (changeId: string) => Promise<unknown>;
}

async function serverDecide(actionId: string, idempotencyKey: string) {
  const { confirmKerbieActionFn } = await import("#/features/kerbie/server");
  return confirmKerbieActionFn({
    data: { input: { actionId, decision: "confirm" }, idempotencyKey },
  });
}

async function serverAbandon(changeId: string) {
  const { abandonMyPolicyChangeFn } = await import("./server");
  return abandonMyPolicyChangeFn({ data: { input: { changeId } } });
}

const LINES: Partial<Record<ActionResult["result"], string>> = {
  already_done: CARD_COPY.alreadyDone,
  awaiting_payment: CARD_COPY.awaitingPayment,
  not_made: CARD_COPY.notMade,
  cancelled: CARD_COPY.cancelled,
  expired: CARD_COPY.expired,
  refused: CARD_COPY.couldnt,
  sent: CARD_COPY.sent,
};

export function KerbieActionDialog({
  actionId,
  onClose,
  decide = serverDecide,
  abandon = serverAbandon,
}: KerbieActionDialogProps) {
  const router = useRouter();
  // One key for this dialog: a second mount replays the first answer, never a second top-up
  const key = useRef(crypto.randomUUID());
  const [answer, setAnswer] = useState<ActionResult | null>(null);
  const closedEarly = useRef(false);
  useEffect(() => {
    let current = true;
    decide(actionId, key.current)
      .then((result) => {
        // Closed by the customer before the answer came: a top-up it started isn't left open.
        // Only Close sets this, so a remount (StrictMode) never drops a payment in progress
        if (closedEarly.current) {
          if (result.ok && result.data.result === "pay") void abandon(result.data.changeId);
          return;
        }
        if (!current) return;
        if (result.ok) setAnswer(result.data);
        else onClose();
      })
      .catch(() => current && onClose());
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionId]);

  function close() {
    if (!answer) closedEarly.current = true;
    if (answer?.result === "pay") void abandon(answer.changeId).then(() => router.invalidate());
    else if (answer?.result === "done") void router.invalidate();
    onClose();
  }

  const line =
    answer && answer.result !== "pay" && answer.result !== "done"
      ? answer.result === "refused" && answer.message !== CARD_COPY.couldnt
        ? `${CARD_COPY.couldnt} ${answer.message}`
        : LINES[answer.result]
      : null;
  return (
    <Dialog
      open
      onClose={close}
      title="Pay for your change"
      actions={
        answer && answer.result !== "pay" ? (
          <Button variant="ghost" onClick={close}>
            Close
          </Button>
        ) : null
      }
    >
      {answer?.result === "pay" ? (
        <Suspense fallback={<p className="pc-note">Loading the payment form…</p>}>
          <StripeCheckout clientSecret={answer.clientSecret} />
        </Suspense>
      ) : answer?.result === "done" ? (
        <p>{answer.outcomeLine}</p>
      ) : line ? (
        <p>{line}</p>
      ) : (
        <p className="pc-note">Loading the payment form…</p>
      )}
    </Dialog>
  );
}
