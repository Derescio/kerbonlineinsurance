import { describe, expect, it } from "vite-plus/test";

import type { ClaimEventView, MessageView, SettlementView } from "#/server/data/claims";
import { claimStatuses } from "#/server/db/schema/values";

import {
  activityLines,
  ageLabel,
  claimTitle,
  declineNoteOf,
  notificationIcon,
  trackerLine,
  trackerStages,
} from "./claim-page-model";
import { CLAIM_STATUS_LABELS, type SubmittedStatus } from "./status-labels";

let nextId = 1;
const at = (iso: string) => new Date(iso);
function event(over: Partial<ClaimEventView> & { type: string; createdAt: Date }): ClaimEventView {
  return { id: nextId++, fromStatus: null, toStatus: null, note: null, ...over };
}
const submitted = event({
  type: "submitted",
  toStatus: "received",
  createdAt: at("2026-09-24T16:58:00Z"),
});
const toStatus = (from: string, to: string, iso: string, note: string | null = null) =>
  event({ type: "status_changed", fromStatus: from, toStatus: to, note, createdAt: at(iso) });

const settlement = (over: Partial<SettlementView> = {}): SettlementView => ({
  approvedPence: 184_000,
  excessPence: 35_000,
  payoutPence: 149_000,
  payeeName: "J Carter",
  accountLast4: "4821",
  status: "scheduled",
  expectedOn: "2026-10-10",
  paidAt: null,
  ...over,
});

const states = (stages: ReturnType<typeof trackerStages>) =>
  stages.map((s) => `${s.key}:${s.state}`);

describe("status labels and titles", () => {
  it("each status has a label and a title", () => {
    for (const status of claimStatuses.filter((s) => s !== "draft") as SubmittedStatus[]) {
      expect(CLAIM_STATUS_LABELS[status]?.label).toBeTruthy();
      expect(claimTitle(status)).toBeTruthy();
    }
    expect(CLAIM_STATUS_LABELS.assessing.label).toBe("Being assessed");
    expect(CLAIM_STATUS_LABELS.settled.label).toBe("Paid");
    expect(CLAIM_STATUS_LABELS.declined.tone).toBe("neutral");
    expect(claimTitle("declined")).toBe("We can’t pay this claim");
  });
});

describe("trackerStages", () => {
  it("received: Claim received is current, with its time; the rest are to come (Figma 304:4983)", () => {
    const stages = trackerStages({ status: "received", events: [submitted] });
    expect(states(stages)).toEqual([
      "received:current",
      "assessing:todo",
      "decision:todo",
      "paid:todo",
    ]);
    expect(stages[0]!.at).toEqual(submitted.createdAt);
    expect(stages[0]!.detail).toBeNull();
    expect(stages[1]!.detail).toBe("An assessor reviews it.");
    expect(stages.map((s) => s.label)).toEqual([
      "Claim received",
      "Being assessed",
      "Decision",
      "Paid",
    ]);
    expect(stages[2]!.detail).toBe("We’ll tell you our decision.");
    expect(stages[3]!.detail).toBe("Your agreed payout is sent.");
  });

  it("assessing → approved → settled: every stage done with its event's time; Paid from settlement_paid", () => {
    const paid = event({ type: "settlement_paid", createdAt: at("2026-10-09T09:05:00Z") });
    const stages = trackerStages({
      status: "settled",
      events: [
        submitted,
        toStatus("received", "assessing", "2026-09-25T08:12:00Z"),
        toStatus("assessing", "approved", "2026-10-02T10:00:00Z"),
        toStatus("approved", "settled", "2026-10-09T09:00:00Z"),
        paid,
      ],
    });
    expect(states(stages)).toEqual([
      "received:done",
      "assessing:done",
      "decision:done",
      "paid:done",
    ]);
    expect(stages[1]!.at).toEqual(at("2026-09-25T08:12:00Z"));
    expect(stages[2]!.detail).toBe("Approved");
    expect(stages[3]!.at).toEqual(paid.createdAt);
  });

  it("settled with no settlement_paid: Paid done at the status_changed → settled time", () => {
    const stages = trackerStages({
      status: "settled",
      events: [
        submitted,
        toStatus("received", "assessing", "2026-09-25T08:12:00Z"),
        toStatus("assessing", "approved", "2026-10-02T10:00:00Z"),
        toStatus("approved", "settled", "2026-10-09T09:00:00Z"),
      ],
    });
    expect(stages[3]!.state).toBe("done");
    expect(stages[3]!.at).toEqual(at("2026-10-09T09:00:00Z"));
  });

  it("received straight to approved: Being assessed done with at null, Decision done with detail 'Approved', Paid current", () => {
    const stages = trackerStages({
      status: "approved",
      events: [submitted, toStatus("received", "approved", "2026-09-30T10:00:00Z")],
    });
    expect(states(stages)).toEqual([
      "received:done",
      "assessing:done",
      "decision:done",
      "paid:current",
    ]);
    expect(stages[1]!.at).toBeNull();
    expect(stages[2]!.detail).toBe("Approved");
  });

  it("declined: three stages, Decision done with detail 'Declined', no Paid stage", () => {
    const stages = trackerStages({
      status: "declined",
      events: [
        submitted,
        toStatus("received", "assessing", "2026-09-25T08:12:00Z"),
        toStatus("assessing", "declined", "2026-09-28T10:00:00Z"),
      ],
    });
    expect(states(stages)).toEqual(["received:done", "assessing:done", "decision:done"]);
    expect(stages[2]!.detail).toBe("Declined");
  });

  it("a reopened claim shows Decision still to come (6.10)", () => {
    const stages = trackerStages({
      status: "assessing",
      events: [
        submitted,
        toStatus("received", "assessing", "2026-09-25T08:12:00Z"),
        toStatus("assessing", "declined", "2026-09-28T10:00:00Z", "Not covered."),
        toStatus("declined", "assessing", "2026-09-30T09:00:00Z"),
      ],
    });
    expect(states(stages)).toEqual([
      "received:done",
      "assessing:current",
      "decision:todo",
      "paid:todo",
    ]);
    expect(stages[2]!.at).toBeNull();
  });

  it("decline, reopen, approve shows Approved with the approval's time (6.10)", () => {
    const stages = trackerStages({
      status: "approved",
      events: [
        submitted,
        toStatus("received", "assessing", "2026-09-25T08:12:00Z"),
        toStatus("assessing", "declined", "2026-09-28T10:00:00Z", "Not covered."),
        toStatus("declined", "assessing", "2026-09-30T09:00:00Z"),
        toStatus("assessing", "approved", "2026-10-02T11:00:00Z"),
      ],
    });
    expect(stages[2]).toMatchObject({
      state: "done",
      detail: "Approved",
      at: at("2026-10-02T11:00:00Z"),
    });
  });

  it("assessing: Being assessed is current with 'Current stage'", () => {
    const stages = trackerStages({
      status: "assessing",
      events: [submitted, toStatus("received", "assessing", "2026-09-25T08:12:00Z")],
    });
    expect(states(stages)).toEqual([
      "received:done",
      "assessing:current",
      "decision:todo",
      "paid:todo",
    ]);
    expect(stages[1]!.detail).toBe("Current stage");
  });
});

describe("trackerLine", () => {
  const base = { handlerName: null, settlement: null, declineNote: null };
  it("received", () => {
    expect(trackerLine({ ...base, status: "received" })).toEqual([
      "An assessor normally picks it up within 1–2 working days.",
    ]);
  });
  it("assessing, with and without a handler", () => {
    expect(trackerLine({ ...base, status: "assessing", handlerName: "Priya Shah" })).toEqual([
      "Priya Shah is reviewing it. We’ll message you if we need anything.",
    ]);
    expect(trackerLine({ ...base, status: "assessing" })).toEqual([
      "We’re reviewing it. We’ll message you if we need anything.",
    ]);
  });
  it("approved, with and without a settlement", () => {
    expect(trackerLine({ ...base, status: "approved", settlement: settlement() })).toEqual([
      "Your payout of £1,490.00 is scheduled for 10 Oct 2026.",
    ]);
    expect(trackerLine({ ...base, status: "approved" })).toEqual([
      "We’ll confirm your payout shortly.",
    ]);
  });
  it("declined, with and without a note", () => {
    const disagree = "If you disagree, reply below and we’ll look again.";
    expect(
      trackerLine({
        ...base,
        status: "declined",
        declineNote: "The damage happened before your cover started.",
      }),
    ).toEqual(["The damage happened before your cover started.", disagree]);
    expect(trackerLine({ ...base, status: "declined" })).toEqual([
      "We’ve sent you a message explaining why.",
      disagree,
    ]);
  });
  it("settled", () => {
    const paid = settlement({ status: "paid", paidAt: at("2026-10-09T09:05:00Z") });
    expect(trackerLine({ ...base, status: "settled", settlement: paid })).toEqual([
      "We paid £1,490.00 on 9 Oct 2026.",
    ]);
  });
  it("declineNoteOf takes the note on the change to declined", () => {
    expect(
      declineNoteOf([
        submitted,
        toStatus("received", "declined", "2026-09-28T10:00:00Z", "Not covered."),
      ]),
    ).toBe("Not covered.");
    expect(declineNoteOf([submitted])).toBeNull();
  });

  it("the latest decline note wins (6.10)", () => {
    expect(
      declineNoteOf([
        submitted,
        toStatus("assessing", "declined", "2026-09-28T10:00:00Z", "First."),
        toStatus("declined", "assessing", "2026-09-30T09:00:00Z"),
        toStatus("assessing", "declined", "2026-10-02T11:00:00Z", "Second."),
      ]),
    ).toBe("Second.");
  });
});

describe("activityLines", () => {
  const staff = (iso: string): MessageView => ({
    id: `m${nextId++}`,
    from: "staff",
    senderName: "Priya Shah",
    body: "Hello",
    createdAt: at(iso),
    isNew: false,
  });
  const mine: MessageView = {
    ...staff("2026-09-26T11:31:00Z"),
    from: "customer",
    senderName: null,
  };
  const file = (note: "photo" | "document", iso: string) =>
    event({ type: "file_added", note, createdAt: at(iso) });

  it("lists newest first, with staff messages and without the customer's own", () => {
    const lines = activityLines({
      events: [submitted, toStatus("received", "assessing", "2026-09-25T08:12:00Z")],
      messages: [staff("2026-09-26T13:10:00Z"), mine],
      settlement: null,
    });
    expect(lines.map((l) => l.text)).toEqual([
      "Priya Shah sent you a message",
      "Claim is being assessed",
      "Claim submitted",
    ]);
    expect(lines.every((l) => l.showTime)).toBe(true);
  });

  it("merges the same London day's files into one line, and keeps two days apart", () => {
    const lines = activityLines({
      events: [
        submitted,
        file("photo", "2026-09-25T09:00:00Z"),
        file("photo", "2026-09-25T09:01:00Z"),
        file("document", "2026-09-25T22:30:00Z"), // 23:30 in London, still the 25th
        file("photo", "2026-09-26T08:00:00Z"),
      ],
      messages: [],
      settlement: null,
    });
    expect(lines.map((l) => l.text)).toEqual([
      "You added 1 photo",
      "You added 2 photos and 1 document",
      "Claim submitted",
    ]);
    expect(lines[0]!.showTime).toBe(false);
    expect(lines[1]!.showTime).toBe(false);
  });

  it("names each status change, the payout and a customer note", () => {
    const lines = activityLines({
      events: [
        toStatus("assessing", "approved", "2026-10-02T10:00:00Z"),
        event({ type: "settlement_scheduled", createdAt: at("2026-10-02T10:05:00Z") }),
        toStatus("approved", "settled", "2026-10-09T09:00:00Z"),
        event({ type: "settlement_paid", createdAt: at("2026-10-09T09:05:00Z") }),
        event({
          type: "note",
          note: "We’ve asked the garage for a quote.",
          createdAt: at("2026-10-03T10:00:00Z"),
        }),
        toStatus("assessing", "declined", "2026-09-28T10:00:00Z"),
      ],
      messages: [],
      settlement: settlement(),
    });
    expect(lines.map((l) => l.text)).toEqual([
      "Payout paid",
      "Claim complete",
      "We’ve asked the garage for a quote.",
      "Payout scheduled for 10 Oct",
      "Claim approved",
      "Claim declined",
    ]);
  });
});

describe("activityLines after a reopen (6.10)", () => {
  it("activity says Claim reopened", () => {
    const lines = activityLines({
      events: [
        submitted,
        toStatus("assessing", "declined", "2026-09-28T10:00:00Z", "Not covered."),
        toStatus("declined", "assessing", "2026-09-30T09:00:00Z"),
      ],
      messages: [],
      settlement: null,
    });
    expect(lines.map((l) => l.text)).toEqual([
      "Claim reopened",
      "Claim declined",
      "Claim submitted",
    ]);
  });
});

describe("notificationIcon and ageLabel", () => {
  it("picks an icon by type", () => {
    expect(notificationIcon("claim.message")).toBe("message");
    expect(notificationIcon("claim.paid")).toBe("card");
    expect(notificationIcon("claim.updated")).toBe("document");
    expect(notificationIcon("payment.failed")).toBe("card");
    expect(notificationIcon("policy.renewal_due")).toBe("document");
  });

  it("gives minutes and hours under a day, then the day", () => {
    const now = at("2026-09-28T12:00:00Z");
    expect(ageLabel(at("2026-09-28T11:55:00Z"), now)).toBe("5m ago");
    expect(ageLabel(at("2026-09-28T10:00:00Z"), now)).toBe("2h ago");
    expect(ageLabel(at("2026-09-26T12:00:00Z"), now)).toBe("26 Sep");
  });
});
