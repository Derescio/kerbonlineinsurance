import type { ChangeForReview } from "#/server/data/policies";

import { ChangeDialog, type Done, type Priced } from "./ChangeDialog";

// Confirm change on an approved referral (6.11b, decision 10; Figma 386:24062): the change as it was
// approved, read-only, priced for today with the underwriter's loading, then 6.3b's Confirm and,
// for a dearer annual change, its top-up.

export function ConfirmApprovedDialog({
  review,
  reference,
  onClose,
  onApplied,
}: {
  review: ChangeForReview;
  reference: string;
  onClose: () => void;
  onApplied: (done: Done, priced: Priced) => void;
}) {
  return (
    <ChangeDialog
      open
      onClose={onClose}
      title="Confirm your approved change"
      reference={reference}
      change={{ approvedChangeId: review.id }}
      onApplied={onApplied}
    >
      <p className="pc-note">
        <strong>{review.summary}</strong>
      </p>
      <p className="pc-note">To change anything, withdraw this and make the change again.</p>
    </ChangeDialog>
  );
}
