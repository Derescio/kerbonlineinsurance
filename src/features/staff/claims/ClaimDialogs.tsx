import { useEffect, useState, type FormEvent } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { Radio } from "#/components/forms/Radio";
import { RadioGroup } from "#/components/forms/RadioGroup";
import { Select } from "#/components/forms/Select";
import { Textarea } from "#/components/forms/Textarea";
import { DECLINE_REASON_LABELS } from "#/features/claims/status";
import { formatPounds } from "#/features/rating/money";
import { CLAIM_DECLINE_REASONS, type ClaimDeclineReason } from "#/server/db/schema/values";

import type { AssignableHandler, StaffClaimView } from "./types";

// The claim page's dialogs (6.10, decisions 11–16; frames 367:20626 to 367:22450)

type Failure = { message: string; fields: Record<string, string> } | null;

const CHOOSE_A_REASON = "Choose a reason.";
const AT_LEAST_10 = "Write at least 10 characters.";

function FailureLine({ failure }: { failure: Failure }) {
  return failure && Object.keys(failure.fields).length === 0 ? (
    <Alert tone="danger">{failure.message}</Alert>
  ) : null;
}

export function ApproveDialog({
  open,
  claim,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  claim: StaffClaimView;
  busy: boolean;
  failure: Failure;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={`Approve ${claim.reference}?`}
      description={`${claim.customer.firstName} will see it’s approved. Next you’ll record the settlement.`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={onConfirm} loading={busy}>
            Approve
          </Button>
        </>
      }
    >
      <FailureLine failure={failure} />
    </Dialog>
  );
}

export function DeclineDialog({
  open,
  claim,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  claim: StaffClaimView;
  busy: boolean;
  failure: Failure;
  onCancel: () => void;
  onConfirm: (reason: ClaimDeclineReason, explanation: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [explanation, setExplanation] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const shown = { ...failure?.fields, ...errors };

  function submit(e: FormEvent) {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!reason) found.reason = CHOOSE_A_REASON;
    if (explanation.trim().length < 10) found.explanation = AT_LEAST_10;
    setErrors(found);
    if (Object.keys(found).length === 0) {
      onConfirm(reason as ClaimDeclineReason, explanation.trim());
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={`Decline ${claim.reference}`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form="decline-form" variant="danger" loading={busy}>
            Decline claim
          </Button>
        </>
      }
    >
      <form id="decline-form" className="claim-staff__form" onSubmit={submit} noValidate>
        <FailureLine failure={failure} />
        <Select
          label="Reason"
          hint="Staff only"
          placeholder="Choose a reason"
          value={reason}
          options={CLAIM_DECLINE_REASONS.map((r) => ({
            value: r,
            label: DECLINE_REASON_LABELS[r],
          }))}
          onChange={(e) => setReason(e.target.value)}
          error={shown.reason}
        />
        <Textarea
          label={`Explanation for ${claim.customer.firstName}`}
          hint={`${claim.customer.firstName} sees this in their claim and as a message from you. ${explanation.length} / 1,000`}
          maxLength={1000}
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
          error={shown.explanation}
        />
      </form>
    </Dialog>
  );
}

export function ReopenDialog({
  open,
  claim,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  claim: StaffClaimView;
  busy: boolean;
  failure: Failure;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (note.trim().length < 10) {
      setError(AT_LEAST_10);
      return;
    }
    setError(undefined);
    onConfirm(note.trim());
  }

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={`Reopen ${claim.reference}?`}
      description={`It goes back to Being assessed. ${claim.customer.firstName} sees the status change.`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form="reopen-form" loading={busy}>
            Reopen
          </Button>
        </>
      }
    >
      <form id="reopen-form" className="claim-staff__form" onSubmit={submit} noValidate>
        <FailureLine failure={failure} />
        <Textarea
          label="Why are you reopening it?"
          hint="Internal: only staff see this."
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          error={error ?? failure?.fields.note}
        />
      </form>
    </Dialog>
  );
}

export function MarkPaidDialog({
  open,
  claim,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  claim: StaffClaimView;
  busy: boolean;
  failure: Failure;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const s = claim.settlement;
  if (!s) return null;
  const firstName = s.payeeName.split(" ")[0];
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={`Mark ${formatPounds(s.payoutPence)} to ${s.payeeName} as paid?`}
      description={`Only do this once the money has been sent. It settles the claim and tells ${firstName}.`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={onConfirm} loading={busy}>
            Mark as paid
          </Button>
        </>
      }
    >
      <FailureLine failure={failure} />
    </Dialog>
  );
}

export function ReassignDialog({
  open,
  claim,
  busy,
  failure,
  loadHandlers,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  claim: StaffClaimView;
  busy: boolean;
  failure: Failure;
  loadHandlers: () => Promise<AssignableHandler[]>;
  onCancel: () => void;
  onConfirm: (toUserId: string | null) => void;
}) {
  const [list, setList] = useState<AssignableHandler[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [choice, setChoice] = useState<string>(claim.handler?.userId ?? "");

  useEffect(() => {
    if (!open) return;
    setLoadFailed(false);
    loadHandlers().then(setList, () => setLoadFailed(true));
  }, [open, loadHandlers]);

  const current = claim.handler?.userId ?? "";
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={`Reassign ${claim.reference}`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            onClick={() => onConfirm(choice === "" ? null : choice)}
            loading={busy}
            disabled={choice === current}
          >
            Reassign
          </Button>
        </>
      }
    >
      <FailureLine failure={failure} />
      {loadFailed && <Alert tone="danger">We couldn’t load the handlers. Try again.</Alert>}
      {list && (
        <RadioGroup legend="Handled by">
          {list.map((h) => (
            <Radio
              key={h.userId}
              name="reassign"
              value={h.userId}
              checked={choice === h.userId}
              onChange={() => setChoice(h.userId)}
              label={`${h.name} (${h.code})`}
              description={
                h.userId === current ? `Current · ${h.openClaims} open` : `${h.openClaims} open`
              }
            />
          ))}
          <Radio
            name="reassign"
            value=""
            checked={choice === ""}
            onChange={() => setChoice("")}
            label="Unassigned (back to the queue)"
          />
        </RadioGroup>
      )}
      {failure?.fields.toUserId && <p role="alert">{failure.fields.toUserId}</p>}
    </Dialog>
  );
}
