import { useState, type FormEvent } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { Dialog } from "#/components/feedback/Dialog";
import { Input } from "#/components/forms/Input";
import { parsePounds, workingDaysFrom } from "#/features/claims/money";
import { todayIso } from "#/features/quote/schemas/dates";
import { formatPounds } from "#/features/rating/money";

import type { SettlementInput, StaffClaimView } from "./types";

// Record or correct a settlement (6.10, decisions 14 and 15; frames 367:21548 to 367:22105)

const plain = (pence: number) => (pence / 100).toFixed(2);

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function SettlementDialog({
  open,
  claim,
  now,
  busy,
  failure,
  onCancel,
  onSave,
}: {
  open: boolean;
  claim: StaffClaimView;
  now: number;
  busy: boolean;
  /** A refusal from the server: a sentence and any field errors */
  failure: { message: string; fields: Record<string, string> } | null;
  onCancel: () => void;
  onSave: (input: Omit<SettlementInput, "claimId" | "version">) => void;
}) {
  const today = todayIso(new Date(now));
  const s = claim.settlement;
  const { compulsoryExcessPence: compulsory, voluntaryExcessPence: voluntary } = claim.policy;
  const [approved, setApproved] = useState(s ? plain(s.approvedPence) : "");
  const [excess, setExcess] = useState(plain(s ? s.excessPence : compulsory + voluntary));
  const [payee, setPayee] = useState(s?.payeeName ?? claim.customer.name);
  const [last4, setLast4] = useState(s?.accountLast4 ?? "");
  const [expectedOn, setExpectedOn] = useState(s?.expectedOn ?? workingDaysFrom(today, 3));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const approvedPence = parsePounds(approved);
  const excessPence = parsePounds(excess);
  const payout =
    approvedPence !== null && excessPence !== null
      ? Math.max(approvedPence - excessPence, 0)
      : null;
  const shown = { ...failure?.fields, ...errors };

  function submit(e: FormEvent) {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (approvedPence === null || approvedPence < 1)
      found.approvedPence = "Enter the approved amount.";
    if (excessPence === null) found.excessPence = "Enter the excess, or 0.";
    if (payee.trim() === "") found.payeeName = "Enter the payee’s name.";
    if (!/^[0-9]{4}$/.test(last4)) found.accountLast4 = "Enter the last 4 digits.";
    if (expectedOn < today || expectedOn > addDays(today, 30)) {
      found.expectedOn = "Choose a date up to 30 days from today.";
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    onSave({
      approvedPence: approvedPence!,
      excessPence: excessPence!,
      payeeName: payee.trim(),
      accountLast4: last4,
      expectedOn,
    });
  }

  const formId = "settlement-form";
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={s ? "Edit settlement" : "Record settlement"}
      description={`${claim.reference} · ${claim.customer.name}`}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            Save settlement
          </Button>
        </>
      }
    >
      <form id={formId} className="claim-staff__form" onSubmit={submit} noValidate>
        {failure && Object.keys(failure.fields).length === 0 && (
          <Alert tone="danger">{failure.message}</Alert>
        )}
        <Input
          label="Approved amount"
          prefix="£"
          inputMode="decimal"
          value={approved}
          onChange={(e) => setApproved(e.target.value)}
          error={shown.approvedPence}
        />
        <Input
          label="Excess"
          prefix="£"
          inputMode="decimal"
          value={excess}
          onChange={(e) => setExcess(e.target.value)}
          hint={`From the policy: ${formatPounds(compulsory)} compulsory, ${formatPounds(voluntary)} voluntary`}
          error={shown.excessPence}
        />
        <div className="claim-staff__payout" aria-live="polite">
          <strong>{`Payout ${payout === null ? "—" : formatPounds(payout)}`}</strong>
          {payout === 0 && approvedPence !== null && (
            <span>The excess is more than the approved amount, so nothing is paid.</span>
          )}
        </div>
        <Input
          label="Payee name"
          value={payee}
          onChange={(e) => setPayee(e.target.value)}
          maxLength={80}
          error={shown.payeeName}
        />
        <Input
          label="Bank account ending"
          inputMode="numeric"
          maxLength={4}
          value={last4}
          onChange={(e) => setLast4(e.target.value.replace(/[^0-9]/g, ""))}
          hint="Last 4 digits of the bank account the payout goes to"
          error={shown.accountLast4}
        />
        <Input
          label="Expected payment date"
          type="date"
          min={today}
          max={addDays(today, 30)}
          value={expectedOn}
          onChange={(e) => setExpectedOn(e.target.value)}
          hint="Up to 30 days from today"
          error={shown.expectedOn}
        />
      </form>
    </Dialog>
  );
}
