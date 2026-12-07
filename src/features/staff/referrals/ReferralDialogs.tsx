import { useEffect, useState, type FormEvent } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { Input } from "#/components/forms/Input";
import { Select } from "#/components/forms/Select";
import { Textarea } from "#/components/forms/Textarea";
import { formatPounds } from "#/features/rating/money";
import { REASON_CODES_BY_PRODUCT, REASON_COPY, REASON_LABELS } from "#/features/rating/reason-copy";
import type { ReasonCode } from "#/server/db/schema/values";

import { productName } from "./search";
import type { ReferralActions, ReferralView } from "./types";

// The referral page's dialogs (6.11, decisions 10 and 11; frames 370:26650 to 370:27424)

export type Failure = { message: string; fields: Record<string, string> } | null;

export const LOADING_ERROR = "Enter a whole number from 0 to 100.";
const NOTE_MAX = 500;

function FailureLine({ failure }: { failure: Failure }) {
  return failure && Object.keys(failure.fields).length === 0 ? (
    <Alert tone="danger">{failure.message}</Alert>
  ) : null;
}

const titleOf = (referral: ReferralView) =>
  `${referral.quoteReference} · ${productName(referral.product)}`;

/** 0–100, whole: null for anything else */
function parseLoading(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[0-9]{1,3}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n <= 100 ? n : null;
}

export const PREVIEW_FAILED = "We couldn’t price that loading. Try again.";

export function ApproveDialog({
  open,
  referral,
  busy,
  failure,
  preview,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  referral: ReferralView;
  busy: boolean;
  failure: Failure;
  preview: ReferralActions["preview"];
  onCancel: () => void;
  onConfirm: (loadingPercent: number, note: string) => void;
}) {
  const was = referral.price?.totalPence ?? null;
  const [loading, setLoading] = useState("0");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [priced, setPriced] = useState<
    { loading: number; totalPence: number } | { loading: number; failed: true } | null
  >(null);
  const percent = parseLoading(loading);

  // The preview prices without writing, 0% included, so the button shows what the decision will
  // total (bundle and multi-policy savings and all); typing settles before it asks (decision 10)
  useEffect(() => {
    if (!open || percent === null) return;
    let live = true;
    const timer = setTimeout(() => {
      preview({ quoteItemId: referral.quoteItemId, loadingPercent: percent })
        .then((p) => {
          if (live) setPriced({ loading: percent, totalPence: p.totalPence });
        })
        .catch(() => {
          // A failed preview isn't a decision: the decide write still says if someone got there first
          if (live) setPriced({ loading: percent, failed: true });
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, percent, preview, referral.quoteItemId]);

  const current = priced?.loading === percent ? priced : null;
  const failed = current !== null && "failed" in current;
  const total =
    current && "totalPence" in current ? current.totalPence : percent === 0 && !failed ? was : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (percent === null) {
      setError(LOADING_ERROR);
      return;
    }
    setError(null);
    onConfirm(percent, note.trim());
  }

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={`Approve ${titleOf(referral)}`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="approve-form"
            loading={busy}
            disabled={percent !== null && total === null}
          >
            {total === null || percent === null ? "Approve" : `Approve at ${formatPounds(total)}`}
          </Button>
        </>
      }
    >
      <form id="approve-form" className="claim-staff__form" onSubmit={submit} noValidate>
        <FailureLine failure={failure} />
        <Input
          label="Loading"
          inputMode="numeric"
          suffix="%"
          hint="0 to 100. Added to the premium only."
          value={loading}
          error={error ?? failure?.fields.loadingPercent}
          onChange={(e) => setLoading(e.target.value)}
        />
        {failed ? (
          <p className="referral__preview" role="alert">
            {PREVIEW_FAILED}
          </p>
        ) : percent !== null && percent > 0 && total !== null && was !== null ? (
          <p className="referral__preview" aria-live="polite">
            {`New price ${formatPounds(total)} a year (was ${formatPounds(was)})`}
          </p>
        ) : null}
        <Textarea
          label="Note"
          optional
          hint={`Staff only · ${note.length} / ${NOTE_MAX}`}
          maxLength={NOTE_MAX}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </form>
    </Dialog>
  );
}

export function DeclineDialog({
  open,
  referral,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  referral: ReferralView;
  busy: boolean;
  failure: Failure;
  onCancel: () => void;
  onConfirm: (reasonCode: ReasonCode, note: string) => void;
}) {
  const [reason, setReason] = useState<ReasonCode>(referral.reasonCode);
  const [note, setNote] = useState("");
  // The item's own rule first, then the product's other reasons, never twice (frame 370:27424;
  // preview check: a home no longer lists car rules)
  const own = REASON_CODES_BY_PRODUCT[referral.product as "car" | "home" | "business"] ?? [];
  const codes = [referral.reasonCode, ...own.filter((c) => c !== referral.reasonCode)];

  function submit(e: FormEvent) {
    e.preventDefault();
    onConfirm(reason, note.trim());
  }

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={`Decline ${titleOf(referral)}`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form="decline-referral-form" variant="danger" loading={busy}>
            Decline quote
          </Button>
        </>
      }
    >
      <form id="decline-referral-form" className="claim-staff__form" onSubmit={submit} noValidate>
        <FailureLine failure={failure} />
        <Select
          label="Reason"
          hint="Staff only"
          value={reason}
          options={codes.map((c) => ({ value: c, label: REASON_LABELS[c] }))}
          error={failure?.fields.reasonCode}
          onChange={(e) => setReason(e.target.value as ReasonCode)}
        />
        <p className="referral__customer-line">
          {`The customer sees: “${REASON_COPY[reason].customer}.”`}
        </p>
        <Textarea
          label="Note"
          optional
          hint={`Staff only · ${note.length} / ${NOTE_MAX}`}
          maxLength={NOTE_MAX}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </form>
    </Dialog>
  );
}
