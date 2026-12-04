import { ukDateFormat } from "#/lib/uk-date";

import type { AuditLastCheck, VerifyOutcome } from "../types";

// How the audit log reads (6.8c; frames 349:12471 to 349:18132). All times in London.

const LONDON_DATE = ukDateFormat({
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});
const UTC_DATE = ukDateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const LONDON_HMS = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/London",
});
const LONDON_HM = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/London",
});

/** "4 Dec 2026, 14:02:31" */
export function formatAuditTime(at: Date): string {
  return `${LONDON_DATE.format(at)}, ${LONDON_HMS.format(at)}`;
}

/** "4 Dec 2026, 14:05" */
function checkedTime(at: Date): string {
  return `${LONDON_DATE.format(at)}, ${LONDON_HM.format(at)}`;
}

/** "3 Dec 2026" for a filter day `2026-12-03` */
export function auditDay(day: string): string {
  return UTC_DATE.format(new Date(`${day}T00:00:00Z`));
}

export function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

export const RECORD_LABELS: Record<string, string> = {
  audit_log: "Audit log",
  checkout_session: "Checkout",
  claim: "Claim",
  customer: "Customer",
  file: "File",
  policy: "Policy",
  quote_item: "Referral",
  review: "Review",
  user: "User",
};

export function recordTypeLabel(type: string): string {
  return RECORD_LABELS[type] ?? type;
}

/** "User 71a2c8d9…" */
export function recordLabel(type: string, id: string): string {
  return `${recordTypeLabel(type)} ${shortId(id)}`;
}

function plain(value: unknown): string {
  if (value === null || value === undefined) return "none";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) return value.map(plain).join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k} ${plain(v)}`)
      .join(", ");
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** One `changes` field as the details show it: "status pending → rejected" */
export function describeChange(field: string, value: unknown): string {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const v = value as Record<string, unknown>;
    if ("from" in v && "to" in v) return `${field} ${plain(v.from)} → ${plain(v.to)}`;
  }
  return `${field} ${plain(value)}`;
}

const CHAIN_REASONS = {
  hash_mismatch: "this row was changed after it was written",
  broken_link: "the row before it is missing or was changed",
  bad_genesis: "the first row was replaced",
  unknown_key_version: "it was signed with a key this server doesn’t have",
} as const;

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/** The panel's sentence for a Verify chain result (decision 8) */
export function verifyMessage(outcome: VerifyOutcome): string {
  if (outcome.ok) {
    const earlier =
      outcome.otherChains > 0
        ? ` ${count(outcome.otherChains, "anchor", "anchors")} from an earlier database set aside.`
        : "";
    return `Chain intact. ${count(outcome.rows, "row", "rows")} checked, ${count(outcome.anchors, "daily anchor matches", "daily anchors match")}. Checked ${checkedTime(outcome.checkedAt)}.${earlier}`;
  }
  if (outcome.kind === "chain") {
    return `Chain broken at row #${outcome.rowId}: ${CHAIN_REASONS[outcome.reason]}.`;
  }
  if (outcome.reason === "anchor_unreadable") return "A daily anchor couldn’t be read.";
  const day = outcome.anchorDay ? ` of ${auditDay(outcome.anchorDay)}` : "";
  return `The newest rows were deleted or rolled back: the daily anchor${day} doesn’t match.`;
}

/** "Last checked 4 Dec 2026, 14:05 by Rosa Alvarez: intact" (the code left off, as the frames) */
export function lastCheckLine(check: AuditLastCheck | null): string {
  if (!check) return "Not checked yet";
  const by = check.byLabel.replace(/ \(H-\d{3}\)$/, "");
  return `Last checked ${checkedTime(check.at)} by ${by}: ${check.ok ? "intact" : "broken"}`;
}
