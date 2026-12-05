import { describe, expect, it } from "vite-plus/test";

import type { VerifyOutcome } from "../types";
import {
  auditDay,
  describeChange,
  formatAuditTime,
  lastCheckLine,
  recordLabel,
  shortId,
  verifyMessage,
} from "./format";

// How the audit log reads (6.8c; frames 349:12471 to 349:18132)

const at = new Date("2026-12-04T14:05:00Z");

describe("times and ids", () => {
  it("formats a row's time in London, winter and summer", () => {
    expect(formatAuditTime(new Date("2026-12-04T14:02:31Z"))).toBe("4 Dec 2026, 14:02:31");
    expect(formatAuditTime(new Date("2026-06-30T23:30:00Z"))).toBe("1 Jul 2026, 00:30:00");
    expect(formatAuditTime(new Date("2026-09-02T08:00:05Z"))).toBe("2 Sep 2026, 09:00:05");
  });

  it("reads a filter day", () => {
    expect(auditDay("2026-12-03")).toBe("3 Dec 2026");
  });

  it("shortens long ids to 8 characters and keeps short ones", () => {
    expect(shortId("71a2c8d9-942b-4c60-b197")).toBe("71a2c8d9…");
    expect(shortId("842")).toBe("842");
  });

  it("labels records by type", () => {
    expect(recordLabel("user", "71a2c8d9-942b")).toBe("User 71a2c8d9…");
    expect(recordLabel("audit_log", "842")).toBe("Audit log 842");
    expect(recordLabel("quote_item", "q1")).toBe("Referral q1");
  });
});

describe("describeChange", () => {
  it("reads a value, a before and after, a list and a name-only field", () => {
    expect(describeChange("revokedSessions", 2)).toBe("revokedSessions 2");
    expect(describeChange("status", { from: "pending", to: "rejected" })).toBe(
      "status pending → rejected",
    );
    expect(describeChange("roles", ["admin", "claims_handler"])).toBe(
      "roles admin, claims_handler",
    );
    expect(describeChange("permissions", "changed")).toBe("permissions changed");
    expect(describeChange("phone", { set: true })).toBe("phone set yes");
    expect(describeChange("failedRowId", null)).toBe("failedRowId none");
  });
});

describe("verifyMessage", () => {
  const intact = (otherChains: number): VerifyOutcome => ({
    ok: true,
    rows: 1172,
    anchors: 2,
    otherChains,
    checkedAt: at,
  });

  it("says the chain is intact, with anchors from an earlier database when there are some", () => {
    expect(verifyMessage(intact(0))).toBe(
      "Chain intact. 1,172 rows checked, 2 daily anchors match. Checked 4 Dec 2026, 14:05.",
    );
    expect(verifyMessage(intact(1))).toBe(
      "Chain intact. 1,172 rows checked, 2 daily anchors match. Checked 4 Dec 2026, 14:05. 1 anchor from an earlier database set aside.",
    );
  });

  it.each([
    ["hash_mismatch", "this row was changed after it was written"],
    ["broken_link", "the row before it is missing or was changed"],
    ["bad_genesis", "the first row was replaced"],
    ["unknown_key_version", "it was signed with a key this server doesn’t have"],
  ] as const)("names the broken row for %s", (reason, words) => {
    expect(verifyMessage({ ok: false, kind: "chain", rowId: 842, reason, checkedAt: at })).toBe(
      `Chain broken at row #842: ${words}.`,
    );
  });

  it("explains an anchor failure", () => {
    const anchor = (reason: "anchor_row_missing" | "anchor_hash_mismatch" | "anchor_unreadable") =>
      verifyMessage({ ok: false, kind: "anchor", anchorDay: "2026-12-03", reason, checkedAt: at });
    const rolledBack =
      "The newest rows were deleted or rolled back: the daily anchor of 3 Dec 2026 doesn’t match.";
    expect(anchor("anchor_row_missing")).toBe(rolledBack);
    expect(anchor("anchor_hash_mismatch")).toBe(rolledBack);
    expect(anchor("anchor_unreadable")).toBe("A daily anchor couldn’t be read.");
  });
});

describe("lastCheckLine", () => {
  it("says who checked it and what they found, or that nobody has", () => {
    expect(lastCheckLine({ at, byLabel: "Rosa Alvarez (H-001)", ok: true })).toBe(
      "Last checked 4 Dec 2026, 14:05 by Rosa Alvarez: intact",
    );
    expect(lastCheckLine({ at, byLabel: "Rosa Alvarez (H-001)", ok: false })).toBe(
      "Last checked 4 Dec 2026, 14:05 by Rosa Alvarez: broken",
    );
    expect(lastCheckLine(null)).toBe("Not checked yet");
  });
});
