import { describe, expect, it } from "vite-plus/test";

import { auditHref, parseAuditSearch } from "./search";

// The audit page's URL (6.8c, decision 2): a hand-edited value is dropped, never an error

describe("parseAuditSearch", () => {
  it("keeps good filters and one cursor", () => {
    expect(
      parseAuditSearch({
        person: "u1",
        action: "staff",
        type: "claim",
        id: "c1",
        from: "2026-12-01",
        to: "2026-12-04",
        before: "900",
      }),
    ).toEqual({
      person: "u1",
      action: "staff",
      type: "claim",
      id: "c1",
      from: "2026-12-01",
      to: "2026-12-04",
      before: 900,
    });
  });

  it("drops a bad action, an id without a type, a bad cursor and an impossible day", () => {
    expect(
      parseAuditSearch({ action: "nope", id: "c1", before: "abc", from: "2026-13-40", to: 5 }),
    ).toEqual({});
  });

  it("keeps a type alone, and before over after when both are sent", () => {
    expect(parseAuditSearch({ type: "user", before: 10, after: 3 })).toEqual({
      type: "user",
      before: 10,
    });
    expect(parseAuditSearch({ after: "0" })).toEqual({});
  });
});

describe("numbers from the router's search parser", () => {
  it("reads a numeric record id as text", () => {
    expect(parseAuditSearch({ type: "audit_log", id: 842 })).toEqual({
      type: "audit_log",
      id: "842",
    });
  });
});

describe("auditHref", () => {
  it("builds the link a person can open in a new tab", () => {
    expect(auditHref({ person: "u1", before: 9 })).toBe("/admin/audit?person=u1&before=9");
    expect(auditHref({})).toBe("/admin/audit");
  });
});
