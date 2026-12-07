import type { ClaimDeclineReason } from "#/server/db/schema/values";

import type { SubmittedStatus } from "./status-labels";

// The claim status rulebook (6.10, decision 10). Pure, so the staff claim page uses it to show
// the actions and the server uses it to refuse every other move.

export type StaffMove = "assess" | "approve" | "decline" | "reopen" | "settle";

export const MOVES: Readonly<Record<StaffMove, { from: SubmittedStatus; to: SubmittedStatus }>> = {
  assess: { from: "received", to: "assessing" },
  approve: { from: "assessing", to: "approved" },
  decline: { from: "assessing", to: "declined" },
  reopen: { from: "declined", to: "assessing" },
  settle: { from: "approved", to: "settled" },
};

/** Claims a handler still has work on; the same as the account's OPEN_CLAIM_STATUSES */
export const STAFF_OPEN_STATUSES = ["received", "assessing", "approved"] as const;

export function canMove(from: string, to: string): boolean {
  return Object.values(MOVES).some((m) => m.from === from && m.to === to);
}

/** The moves open from a status. Settling needs a recorded settlement */
export function movesFrom(status: string, opts: { hasSettlement: boolean }): StaffMove[] {
  return (Object.keys(MOVES) as StaffMove[]).filter(
    (move) => MOVES[move].from === status && (move !== "settle" || opts.hasSettlement),
  );
}

export const DECLINE_REASON_LABELS: Readonly<Record<ClaimDeclineReason, string>> = {
  not_covered: "Not covered by the policy",
  below_excess: "Below the excess",
  outside_cover_dates: "Outside the cover dates",
  not_enough_evidence: "Not enough evidence",
  misrepresentation: "Details given were wrong",
  duplicate: "Duplicate claim",
};
