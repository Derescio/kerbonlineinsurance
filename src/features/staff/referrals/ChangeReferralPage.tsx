import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { useToast } from "#/components/feedback/Toaster";
import { Input } from "#/components/forms/Input";
import { Select } from "#/components/forms/Select";
import { Textarea } from "#/components/forms/Textarea";
import { ConfirmDialog } from "#/features/auth/two-factor/ConfirmDialog";
import { tierName } from "#/features/quote/labels";
import { formatPounds } from "#/features/rating/money";
import { REASON_CODES_BY_PRODUCT, REASON_COPY, REASON_LABELS } from "#/features/rating/reason-copy";
import type { WriteResult } from "#/lib/validation";
import type { ReasonCode } from "#/server/db/schema/values";

import { ageLabel, longDay, longTime } from "../claims/dates";
import { LOADING_ERROR, PREVIEW_FAILED, type Failure } from "./ReferralDialogs";
import { HistoryCard } from "./ReferralPage";
import { productName } from "./search";
import {
  CHANGE_GONE_STAFF,
  REFERRAL_DECIDED,
  type ChangeDecided,
  type ChangeDecision,
  type ChangePrice,
  type ChangeReferralView,
} from "./types";
import { useReferralWrite } from "./use-referral-write";
import "../claims/claims-console.css";
import "./referrals-console.css";

// A referred policy change in the staff console (6.11b, decisions 7 to 9; frames 386:20599 to
// 386:21879): the change beside the policy as it stands, what the customer would pay today, and
// Approve with a loading or Decline.

export interface ChangeReferralActions {
  preview: (input: { changeId: string; loadingPercent: number }) => Promise<ChangePrice | null>;
  decide: (input: ChangeDecision, idempotencyKey: string) => Promise<WriteResult<ChangeDecided>>;
}

type Open = "approve" | "decline" | null;

function statusOf(view: ChangeReferralView, now: number) {
  switch (view.status) {
    case "referred": {
      const age = ageLabel(view.sentAt, now);
      return {
        tone: "warning" as const,
        text: age === "today" ? "Waiting since today" : `Waiting ${age}`,
      };
    }
    case "approved":
      return {
        tone: "success" as const,
        text: `Approved${view.approvedLoading ? ` +${view.approvedLoading}%` : ""} · waiting for the customer`,
      };
    case "applied":
      return { tone: "success" as const, text: "Approved and made" };
    case "declined":
      return { tone: "danger" as const, text: "Declined" };
    default:
      return { tone: "neutral" as const, text: "Withdrawn" };
  }
}

const settlementLine = (price: ChangePrice) =>
  price.settlement === "charge"
    ? `Customer pays ${formatPounds(price.amountPence)} today for the rest of the year`
    : price.settlement === "refund"
      ? `Customer is refunded ${formatPounds(price.amountPence)} today`
      : price.settlement === "instalments"
        ? price.amountPence >= 0
          ? `Each remaining payment goes up by ${formatPounds(price.amountPence)}`
          : `Each remaining payment goes down by ${formatPounds(-price.amountPence)}`
        : "The customer’s price stays the same";

export function ChangeReferralPage({
  view,
  actions,
  now,
  onChanged,
}: {
  view: ChangeReferralView;
  actions: ChangeReferralActions;
  now: number;
  /** Re-reads the change and the nav badge */
  onChanged: () => void;
}) {
  const toast = useToast();
  const title = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState<Open>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ retry: () => void } | null>(null);
  const confirmFresh = useCallback((retry: () => void) => setConfirm({ retry }), []);
  const write = useReferralWrite(`change:${view.changeId}:${open ?? "page"}`, confirmFresh);
  const waiting = view.status === "referred";
  const status = statusOf(view, now);
  const heading = `${view.policyReference} · Policy change`;

  function close() {
    setOpen(null);
    setFailure(null);
  }
  const handlers = {
    done: (data: ChangeDecided) => {
      close();
      if (data.outcome === "withdrawn") setGone(CHANGE_GONE_STAFF);
      else {
        toast({
          tone: "success",
          title: `${view.policyReference} change ${data.outcome === "approved" ? "approved" : "declined"}.`,
        });
      }
      onChanged();
      requestAnimationFrame(() => title.current?.focus());
    },
    decided: () => {
      close();
      setGone(REFERRAL_DECIDED);
    },
    refused: (error: { message: string; fields: Record<string, string> }) =>
      setFailure({ message: error.message, fields: error.fields }),
  };

  return (
    <article className="claim-staff referral" aria-labelledby="change-title">
      <a href="/staff/referrals" className="claim-staff__back">
        ← Referrals
      </a>
      <h1 id="change-title" className="claims-queue__title" ref={title} tabIndex={-1}>
        {heading}
      </h1>
      {gone && (
        <Alert
          tone="warning"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => (window.location.href = "/staff/referrals")}
            >
              Back to referrals
            </Button>
          }
        >
          <p className="claim-staff__alert-text">
            {gone === CHANGE_GONE_STAFF
              ? `${CHANGE_GONE_STAFF}. The customer changed their policy.`
              : gone}
          </p>
        </Alert>
      )}
      <div className="claim-staff__summary">
        <Badge tone={status.tone}>{status.text}</Badge>
        <p className="claim-staff__lead">{view.summary}</p>
        <p className="claims-queue__muted">{`Sent ${longTime(view.sentAt)}`}</p>
        {view.confirmBy && view.status === "approved" && (
          <p className="claims-queue__muted">{`Confirm by ${longDay(view.confirmBy)}`}</p>
        )}
      </div>
      {waiting && (
        <section className="claim-staff__actions" aria-label="Change actions">
          <Button onClick={() => setOpen("approve")} disabled={!view.canApprove}>
            Approve
          </Button>
          <Button variant="secondary" onClick={() => setOpen("decline")}>
            Decline
          </Button>
          {!view.canApprove && (
            <p className="claims-queue__muted">This car can’t be priced on the policy’s rates</p>
          )}
          {view.canApprove && view.policy.loadingPercent !== null && (
            <p className="claims-queue__muted">A new loading replaces the current one.</p>
          )}
        </section>
      )}

      <div className="claim-staff__grid">
        <div className="claim-staff__main">
          <section className="claim-staff__card" aria-labelledby="change-why">
            <h2 id="change-why" className="claim-staff__h2">
              Why it was referred
            </h2>
            <p className="claim-staff__strong">{view.staffReason}</p>
            <p className="claims-queue__muted">{REASON_LABELS[view.reasonCode]}</p>
          </section>
          <section className="claim-staff__card" aria-labelledby="change-what">
            <h2 id="change-what" className="claim-staff__h2">
              The change
            </h2>
            {view.change.now.map((line) => (
              <p key={`now:${line}`} className="claim-staff__row">
                <span>Now</span>
                <span>{line}</span>
              </p>
            ))}
            {view.change.asked.map((line) => (
              <p key={`asked:${line}`} className="claim-staff__row">
                <span>Asked for</span>
                <span>{line}</span>
              </p>
            ))}
          </section>
          <section className="claim-staff__card" aria-labelledby="change-policy">
            <h2 id="change-policy" className="claim-staff__h2">
              The policy
            </h2>
            <p className="claim-staff__strong">
              {`${view.policyReference} · ${tierName(view.policy.coverLevel)} · Paid ${view.policy.paymentPlan === "monthly" ? "monthly" : "annually"}`}
            </p>
            <p>{`${longDay(view.policy.startsOn)} – ${longDay(view.policy.endsOn)}`}</p>
            {view.policy.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            <p>
              {view.policy.loadingPercent === null
                ? "No loading on this policy"
                : `Loading +${view.policy.loadingPercent}% · ${view.policy.approvals.join("; ")}`}
            </p>
          </section>
          <section className="claim-staff__card" aria-labelledby="change-price">
            <h2 id="change-price" className="claim-staff__h2">
              The price
            </h2>
            {view.price ? (
              <>
                <p className="claim-staff__row">
                  <span>A year now</span>
                  <span>{formatPounds(view.price.nowPence)}</span>
                </p>
                <p className="claim-staff__row">
                  <span>
                    {view.approvedLoading
                      ? `A year with the change, +${view.approvedLoading}%`
                      : "A year with the change"}
                  </span>
                  <span>{formatPounds(view.price.afterPence)}</span>
                </p>
                <p className="claim-staff__row">
                  <span>Difference for a year, with IPT</span>
                  <span>{formatPounds(view.price.diffPence)}</span>
                </p>
                <p className="claim-staff__strong">{settlementLine(view.price)}</p>
                <p className="claims-queue__muted">
                  {`For the rest of the year (${view.price.daysLeft} of ${view.price.termDays} days) · Rating version ${view.price.ratingVersion}`}
                </p>
              </>
            ) : (
              <p className="claims-queue__muted">Can’t be priced on the policy’s rates.</p>
            )}
          </section>
        </div>
        <div className="claim-staff__side">
          <section className="claim-staff__card" aria-labelledby="change-customer">
            <h2 id="change-customer" className="claim-staff__h2">
              Customer
            </h2>
            <p className="claim-staff__strong">{view.customer.name}</p>
            <p>{view.customer.email}</p>
            {view.customer.mobile && <p>{view.customer.mobile}</p>}
          </section>
          <HistoryCard history={view.history} />
        </div>
      </div>

      {open === "approve" && (
        <ApproveChangeDialog
          view={view}
          busy={write.busy}
          failure={failure}
          preview={actions.preview}
          onCancel={close}
          onConfirm={(loadingPercent, note) =>
            void write.run(
              (key) =>
                actions.decide(
                  {
                    decision: "approve",
                    changeId: view.changeId,
                    loadingPercent,
                    ...(note ? { note } : {}),
                  },
                  key,
                ),
              handlers,
            )
          }
        />
      )}
      {open === "decline" && (
        <DeclineChangeDialog
          view={view}
          busy={write.busy}
          failure={failure}
          onCancel={close}
          onConfirm={(reasonCode, note) =>
            void write.run(
              (key) =>
                actions.decide(
                  {
                    decision: "decline",
                    changeId: view.changeId,
                    reasonCode,
                    ...(note ? { note } : {}),
                  },
                  key,
                ),
              handlers,
            )
          }
        />
      )}
      <ConfirmDialog
        open={confirm !== null}
        description="Enter the 6-digit code from your authenticator app to decide this change."
        onCancel={() => setConfirm(null)}
        onConfirmed={() => {
          const retry = confirm?.retry;
          setConfirm(null);
          retry?.();
        }}
      />
    </article>
  );
}

const NOTE_MAX = 500;

function parseLoading(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[0-9]{1,3}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n <= 100 ? n : null;
}

function FailureLine({ failure }: { failure: Failure }) {
  return failure && Object.keys(failure.fields).length === 0 ? (
    <Alert tone="danger">{failure.message}</Alert>
  ) : null;
}

/** Approve with a loading (frames 386:21621 to 386:21879): the year and today's payment, live */
function ApproveChangeDialog({
  view,
  busy,
  failure,
  preview,
  onCancel,
  onConfirm,
}: {
  view: ChangeReferralView;
  busy: boolean;
  failure: Failure;
  preview: ChangeReferralActions["preview"];
  onCancel: () => void;
  onConfirm: (loadingPercent: number, note: string) => void;
}) {
  const [loading, setLoading] = useState("0");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [priced, setPriced] = useState<
    { loading: number; price: ChangePrice | null } | { loading: number; failed: true } | null
  >(null);
  const percent = parseLoading(loading);

  useEffect(() => {
    if (percent === null) return;
    let live = true;
    const timer = setTimeout(() => {
      preview({ changeId: view.changeId, loadingPercent: percent })
        .then((price) => live && setPriced({ loading: percent, price }))
        .catch(() => live && setPriced({ loading: percent, failed: true }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [percent, preview, view.changeId]);

  const current = priced?.loading === percent ? priced : null;
  const failed = current !== null && "failed" in current;
  const price = current && "price" in current ? current.price : null;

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
      open
      onClose={onCancel}
      title={`Approve ${view.policyReference} · Policy change`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form="approve-change-form" loading={busy}>
            {percent === null ? "Approve" : `Approve at +${percent}%`}
          </Button>
        </>
      }
    >
      <form id="approve-change-form" className="claim-staff__form" onSubmit={submit} noValidate>
        <FailureLine failure={failure} />
        <Input
          label="Loading"
          inputMode="numeric"
          suffix="%"
          hint="0 to 100. Added to the premium from this change on, and carried into the renewal."
          value={loading}
          error={error ?? failure?.fields.loadingPercent}
          onChange={(e) => setLoading(e.target.value)}
        />
        {failed ? (
          <p className="referral__preview" role="alert">
            {PREVIEW_FAILED}
          </p>
        ) : price ? (
          <div className="referral__preview" aria-live="polite">
            <p>{`With the change ${formatPounds(price.afterPence)} a year (now ${formatPounds(price.nowPence)})`}</p>
            <p>{settlementLine(price)}</p>
          </div>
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

function DeclineChangeDialog({
  view,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  view: ChangeReferralView;
  busy: boolean;
  failure: Failure;
  onCancel: () => void;
  onConfirm: (reasonCode: ReasonCode, note: string) => void;
}) {
  const [reason, setReason] = useState<ReasonCode>(view.reasonCode);
  const [note, setNote] = useState("");
  const own = REASON_CODES_BY_PRODUCT[view.product as "car" | "home" | "business"] ?? [];
  const codes = [view.reasonCode, ...own.filter((c) => c !== view.reasonCode)];

  function submit(e: FormEvent) {
    e.preventDefault();
    onConfirm(reason, note.trim());
  }

  return (
    <Dialog
      open
      onClose={onCancel}
      title={`Decline ${view.policyReference} · ${productName(view.product)} change`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form="decline-change-form" variant="danger" loading={busy}>
            Decline change
          </Button>
        </>
      }
    >
      <form id="decline-change-form" className="claim-staff__form" onSubmit={submit} noValidate>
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
