import { useState } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { Radio } from "#/components/forms/Radio";
import { RadioGroup } from "#/components/forms/RadioGroup";
import { REVIEW_REJECT_REASON_LABELS } from "#/features/reviews/schema";
import { reviewRejectReasons, type ReviewRejectReason } from "#/server/db/schema/values";

// Choosing why a review isn't published (6.8, decisions 5 and 6; frames 338:12246, 338:12491 and
// 338:12717). One dialog for Reject and Take down: only the words differ.

export const CHOOSE_A_REASON = "Choose a reason.";

const COPY = {
  reject: {
    title: "Reject this review?",
    description: "The customer sees the reason and can edit their review and send it again.",
    button: "Reject review",
  },
  takedown: {
    title: "Take down this review?",
    description: "It comes off our site. The customer sees the reason.",
    button: "Take down review",
  },
} as const;

export function ReasonDialog({
  open,
  mode,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  mode: "reject" | "takedown";
  busy: boolean;
  /** A failed send, shown in the dialog: the card behind it is inert while it's open */
  failure: string | null;
  onCancel: () => void;
  onConfirm: (reason: ReviewRejectReason) => void;
}) {
  const [reason, setReason] = useState<ReviewRejectReason | null>(null);
  const [error, setError] = useState<string | null>(null);
  const copy = COPY[mode];

  function close() {
    setReason(null);
    setError(null);
    onCancel();
  }

  function confirm() {
    if (!reason) {
      setError(CHOOSE_A_REASON);
      return;
    }
    onConfirm(reason);
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={copy.title}
      description={copy.description}
      actions={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirm} loading={busy}>
            {copy.button}
          </Button>
        </>
      }
    >
      {open && failure && (
        <Alert tone="danger" announce>
          {failure}
        </Alert>
      )}
      {open && (
        <RadioGroup legend="Reason" error={error ?? undefined}>
          {reviewRejectReasons.map((code) => (
            <Radio
              key={code}
              name="reason"
              value={code}
              label={REVIEW_REJECT_REASON_LABELS[code]}
              checked={reason === code}
              onChange={() => {
                setReason(code);
                setError(null);
              }}
            />
          ))}
        </RadioGroup>
      )}
    </Dialog>
  );
}
