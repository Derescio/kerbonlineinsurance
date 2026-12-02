import type { BadgeProps } from "#/components/display/Badge";

// One set of status labels for every page that shows a sent claim (6.6, decision 3): the Claims
// centre, the claim page and the Overview's Open claims card. The frames' words win.

export type SubmittedStatus = "received" | "assessing" | "approved" | "declined" | "settled";

export const CLAIM_STATUS_LABELS: Record<
  SubmittedStatus,
  { label: string; tone: BadgeProps["tone"] }
> = {
  received: { label: "Received", tone: "info" },
  assessing: { label: "Being assessed", tone: "info" },
  approved: { label: "Approved", tone: "success" },
  declined: { label: "Declined", tone: "neutral" },
  settled: { label: "Paid", tone: "success" },
};

/** A status's badge; an unknown one shows as itself, in neutral */
export function statusBadge(status: string): { label: string; tone: BadgeProps["tone"] } {
  return (
    CLAIM_STATUS_LABELS[status as SubmittedStatus] ?? { label: status, tone: "neutral" as const }
  );
}
