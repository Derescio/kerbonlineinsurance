import { describe, expect, it } from "vite-plus/test";

import { OPEN_CLAIM_STATUSES } from "#/server/account/constants";
import { CLAIM_DECLINE_REASONS, claimStatuses } from "#/server/db/schema/values";

import {
  DECLINE_REASON_LABELS,
  MOVES,
  STAFF_OPEN_STATUSES,
  canMove,
  movesFrom,
  type StaffMove,
} from "./status";

// The claim status rulebook (6.10, decision 10)

describe("the status rulebook", () => {
  it("every allowed move passes", () => {
    for (const { from, to } of Object.values(MOVES)) expect(canMove(from, to)).toBe(true);
  });

  it("every other move is refused", () => {
    const allowed = new Set(Object.values(MOVES).map(({ from, to }) => `${from}>${to}`));
    for (const from of claimStatuses) {
      for (const to of claimStatuses) {
        if (allowed.has(`${from}>${to}`)) continue;
        expect(canMove(from, to), `${from} → ${to}`).toBe(false);
      }
    }
    for (const to of claimStatuses) expect(canMove("settled", to)).toBe(false);
    for (const s of claimStatuses) {
      expect(canMove("draft", s)).toBe(false);
      expect(canMove(s, "draft")).toBe(false);
    }
    expect(canMove("approved", "declined")).toBe(false);
    expect(canMove("nonsense", "assessing")).toBe(false);
  });

  it("settle needs a settlement", () => {
    expect(movesFrom("approved", { hasSettlement: false })).toEqual([]);
    expect(movesFrom("approved", { hasSettlement: true })).toEqual<StaffMove[]>(["settle"]);
    expect(movesFrom("assessing", { hasSettlement: false })).toEqual<StaffMove[]>([
      "approve",
      "decline",
    ]);
    expect(movesFrom("declined", { hasSettlement: false })).toEqual<StaffMove[]>(["reopen"]);
    expect(movesFrom("received", { hasSettlement: false })).toEqual<StaffMove[]>(["assess"]);
    expect(movesFrom("settled", { hasSettlement: true })).toEqual([]);
    expect(movesFrom("draft", { hasSettlement: false })).toEqual([]);
  });

  it("open statuses match the account's", () => {
    expect([...STAFF_OPEN_STATUSES]).toEqual([...OPEN_CLAIM_STATUSES]);
  });

  it("every decline reason has a label", () => {
    for (const reason of CLAIM_DECLINE_REASONS) {
      expect(DECLINE_REASON_LABELS[reason]).toMatch(/^[A-Z]/);
    }
    expect(DECLINE_REASON_LABELS.below_excess).toBe("Below the excess");
  });
});
