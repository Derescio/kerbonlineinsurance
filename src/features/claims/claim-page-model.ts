import { formatPounds } from "#/features/rating/money";
import { ukDateFormat } from "#/lib/uk-date";
import type { ClaimEventView, MessageView, SettlementView } from "#/server/data/claims";

import type { SubmittedStatus } from "./status-labels";

// The claim page's model (6.6, decisions 3–5 and 14): what the tracker, the line under it and the
// activity list say, worked out from the claim's status, its customer-visible events and its
// messages. The components only render it.

const TITLES: Record<SubmittedStatus, string> = {
  received: "We’ve received your claim",
  assessing: "Your claim is being assessed",
  approved: "Your claim is approved",
  declined: "We can’t pay this claim",
  settled: "Your claim is complete",
};

export const claimTitle = (status: SubmittedStatus) => TITLES[status];

// --- Dates, in London time ---

const LONDON_DAY = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Europe/London",
});
const DAY_MONTH = ukDateFormat({ day: "numeric", month: "short", timeZone: "Europe/London" });
const UTC_DAY_MONTH = ukDateFormat({ day: "numeric", month: "short", timeZone: "UTC" });
const UTC_LONG = ukDateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const LONDON_LONG = ukDateFormat({
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

const LONDON_TIME = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/London",
});

/** "24 Sep 2026 at 17:58", in London time */
export const dateAtTime = (at: Date) => `${LONDON_LONG.format(at)} at ${LONDON_TIME.format(at)}`;
/** "24 Sep 2026", in London time */
export const longDate = (at: Date) => LONDON_LONG.format(at);
/** "25 Sep", in London time */
export const shortDate = (at: Date) => DAY_MONTH.format(at);
/** "17:58", in London time */
export const clockTime = (at: Date) => LONDON_TIME.format(at);
/** An ISO day ("2026-10-10") as "10 Oct 2026" */
export const isoLongDate = (iso: string) => UTC_LONG.format(isoDay(iso));

/** The London calendar day, "2026-09-25" */
export const londonDay = (at: Date) => LONDON_DAY.format(at);
const isoDay = (iso: string) => new Date(`${iso}T00:00:00Z`);

// --- The tracker ---

export type StageKey = "received" | "assessing" | "decision" | "paid";

export interface TrackerStage {
  key: StageKey;
  label: string;
  state: "done" | "current" | "todo";
  /** When it happened; null for a stage still to come, or one the data skipped */
  at: Date | null;
  detail: string | null;
}

export interface TrackerInput {
  status: SubmittedStatus;
  events: ClaimEventView[];
}

const LABELS: Record<StageKey, string> = {
  received: "Claim received",
  assessing: "Being assessed",
  decision: "Decision",
  paid: "Paid",
};

const TODO_DETAIL: Partial<Record<StageKey, string>> = {
  assessing: "An assessor reviews it.",
  decision: "We’ll tell you our decision.",
  paid: "Your agreed payout is sent.",
};

/** How far each status has got: the stages it has finished. A received claim is at its first stage
 * (Figma 304:4983), not past it */
const DONE_THROUGH: Record<SubmittedStatus, number> = {
  received: 0,
  assessing: 1,
  approved: 3,
  declined: 3,
  settled: 4,
};

const firstAt = (events: ClaimEventView[], match: (e: ClaimEventView) => boolean) =>
  events.find(match)?.createdAt ?? null;

/** The newest matching event (6.10: a reopened claim's earlier decision no longer counts) */
const lastOf = (events: ClaimEventView[], match: (e: ClaimEventView) => boolean) =>
  events.filter(match).at(-1) ?? null;

export function trackerStages({ status, events }: TrackerInput): TrackerStage[] {
  const ordered = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const changedTo = (to: string) => (e: ClaimEventView) =>
    e.type === "status_changed" && e.toStatus === to;
  const when: Record<StageKey, Date | null> = {
    received: firstAt(ordered, (e) => e.type === "submitted"),
    assessing: firstAt(ordered, changedTo("assessing")),
    decision:
      lastOf(ordered, (e) => changedTo("approved")(e) || changedTo("declined")(e))?.createdAt ??
      null,
    paid:
      firstAt(ordered, (e) => e.type === "settlement_paid") ??
      firstAt(ordered, changedTo("settled")),
  };
  // Being assessed is done once a claim has moved past it, even if no event says so
  const doneCount = DONE_THROUGH[status];
  const keys: StageKey[] =
    status === "declined"
      ? ["received", "assessing", "decision"]
      : ["received", "assessing", "decision", "paid"];

  return keys.map((key, i) => {
    const state = i < doneCount ? "done" : i === doneCount ? "current" : "todo";
    // Received is current from the moment it happens, so it shows that time instead (304:4983)
    const timed = state === "done" || (state === "current" && key === "received");
    let detail: string | null = null;
    if (state === "current") detail = timed && when[key] ? null : "Current stage";
    else if (state === "todo") detail = TODO_DETAIL[key] ?? null;
    else if (key === "decision") detail = status === "declined" ? "Declined" : "Approved";
    return { key, label: LABELS[key], state, at: timed ? when[key] : null, detail };
  });
}

/** The reason a handler gave on the change to `declined`, if any */
export function declineNoteOf(events: ClaimEventView[]): string | null {
  const change = lastOf(
    [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    (e) => e.type === "status_changed" && e.toStatus === "declined",
  );
  return change?.note ?? null;
}

export function trackerLine(input: {
  status: SubmittedStatus;
  handlerName: string | null;
  settlement: SettlementView | null;
  declineNote: string | null;
}): string[] {
  const { status, handlerName, settlement, declineNote } = input;
  switch (status) {
    case "received":
      return ["An assessor normally picks it up within 1–2 working days."];
    case "assessing":
      return [
        `${handlerName ? `${handlerName} is` : "We’re"} reviewing it. We’ll message you if we need anything.`,
      ];
    case "approved":
      return settlement
        ? [
            `Your payout of ${formatPounds(settlement.payoutPence)} is scheduled for ${UTC_LONG.format(isoDay(settlement.expectedOn))}.`,
          ]
        : ["We’ll confirm your payout shortly."];
    case "declined":
      return [
        declineNote ?? "We’ve sent you a message explaining why.",
        "If you disagree, reply below and we’ll look again.",
      ];
    case "settled":
      return settlement?.paidAt
        ? [
            `We paid ${formatPounds(settlement.payoutPence)} on ${LONDON_LONG.format(settlement.paidAt)}.`,
          ]
        : ["Your claim is complete."];
  }
}

// --- Activity ---

export interface ActivityLine {
  key: string;
  text: string;
  at: Date;
  /** Events and messages show their time; added files show the day only */
  showTime: boolean;
}

const STATUS_LINES: Record<string, string> = {
  assessing: "Claim is being assessed",
  approved: "Claim approved",
  declined: "Claim declined",
  settled: "Claim complete",
  received: "Claim received",
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function activityLines(input: {
  events: ClaimEventView[];
  messages: MessageView[];
  settlement: SettlementView | null;
}): ActivityLine[] {
  const lines: ActivityLine[] = [];
  const files = new Map<string, { photos: number; documents: number; at: Date }>();

  for (const e of input.events) {
    const key = `e${e.id}`;
    switch (e.type) {
      case "submitted":
        lines.push({ key, text: "Claim submitted", at: e.createdAt, showTime: true });
        break;
      case "status_changed":
        if (e.fromStatus === "declined" && e.toStatus === "assessing") {
          lines.push({ key, text: "Claim reopened", at: e.createdAt, showTime: true });
        } else if (e.toStatus && STATUS_LINES[e.toStatus]) {
          lines.push({ key, text: STATUS_LINES[e.toStatus]!, at: e.createdAt, showTime: true });
        }
        break;
      case "settlement_scheduled":
        lines.push({
          key,
          text: input.settlement
            ? `Payout scheduled for ${UTC_DAY_MONTH.format(isoDay(input.settlement.expectedOn))}`
            : "Payout scheduled",
          at: e.createdAt,
          showTime: true,
        });
        break;
      case "settlement_paid":
        lines.push({ key, text: "Payout paid", at: e.createdAt, showTime: true });
        break;
      case "note":
        if (e.note) lines.push({ key, text: e.note, at: e.createdAt, showTime: true });
        break;
      case "file_added": {
        const day = londonDay(e.createdAt);
        const group = files.get(day) ?? { photos: 0, documents: 0, at: e.createdAt };
        if (e.note === "document") group.documents++;
        else group.photos++;
        if (e.createdAt > group.at) group.at = e.createdAt;
        files.set(day, group);
        break;
      }
    }
  }

  for (const [day, g] of files) {
    const parts = [
      g.photos ? count(g.photos, "photo") : null,
      g.documents ? count(g.documents, "document") : null,
    ].filter(Boolean);
    lines.push({
      key: `f${day}`,
      text: `You added ${parts.join(" and ")}`,
      at: g.at,
      showTime: false,
    });
  }

  for (const m of input.messages) {
    if (m.from !== "staff") continue;
    lines.push({
      key: `m${m.id}`,
      text: `${m.senderName ?? "Your claims handler"} sent you a message`,
      at: m.createdAt,
      showTime: true,
    });
  }

  return lines.sort((a, b) => b.at.getTime() - a.at.getTime());
}

// --- The bell ---

export function notificationIcon(type: string): "message" | "card" | "document" {
  if (type === "claim.message") return "message";
  if (type === "claim.paid" || type.startsWith("payment.")) return "card";
  return "document";
}

/** "5m ago" and "2h ago" under a day, then "26 Sep" */
export function ageLabel(at: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  return DAY_MONTH.format(at);
}
