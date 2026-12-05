import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import type { AuditActions, AuditPage, AuditPerson, AuditSearch } from "../types";
import { CUSTOMER_ID, emptyPage, firstPage, lastCheck, people, PRIYA_ID } from "./audit.fixtures";
import { AuditLog } from "./AuditLog";
import { NoAuditAccess } from "./NoAuditAccess";

// The audit log page (6.8c; frames 349:12471 to 349:18132)

const actions = { findPerson: vi.fn(), verify: vi.fn() };
const onNavigate = vi.fn();
const onChanged = vi.fn();

beforeEach(() => {
  actions.findPerson.mockReset();
  actions.verify.mockReset();
  onNavigate.mockReset();
  onChanged.mockReset();
});

async function show({
  search = {},
  auditPage = firstPage,
  personLabel = null,
  check = null,
  width = 1440,
}: {
  search?: AuditSearch;
  auditPage?: AuditPage;
  personLabel?: AuditPerson | null;
  check?: typeof lastCheck | null;
  width?: number;
} = {}) {
  await page.viewport(width, 900);
  return renderWithRouter(
    <AuditLog
      search={search}
      page={auditPage}
      people={people}
      personLabel={personLabel}
      lastCheck={check}
      actions={actions as unknown as AuditActions}
      onNavigate={onNavigate}
      onChanged={onChanged}
    />,
    "/admin/audit",
  );
}

const row = (id: number) => page.getByRole("row").filter({ hasText: `#${id}` });

describe("the rows", () => {
  it("show time, row number, actor, role, description, action name and short record", async () => {
    await show();
    const r = row(893);
    await expect.element(r.getByText("4 Dec 2026, 14:02:31")).toBeVisible();
    await expect.element(r.getByRole("link", { name: "Priya Shah (H-002)" })).toBeVisible();
    await expect.element(r.getByText("Admin, Claims handler")).toBeVisible();
    await expect
      .element(r.getByText("An admin added or removed a staff member's roles"))
      .toBeVisible();
    await expect.element(r.getByText("staff.roles_changed")).toBeVisible();
    await expect.element(r.getByRole("link", { name: "User 71a2c8d9…" })).toBeVisible();
    // The system is no link
    await expect.element(row(890).getByText("System")).toBeVisible();
    expect(row(890).getByRole("link", { name: "System" }).elements()).toHaveLength(0);
  });

  it("Show details lists changes, reason and request, and Hide details closes them", async () => {
    await show();
    const r = row(893);
    await r.getByRole("button", { name: "Show details" }).click();
    await expect.element(page.getByText("status pending → rejected")).toBeVisible();
    await expect.element(page.getByText("added admin")).toBeVisible();
    await expect.element(page.getByText("Reason Cover for the weekend shift")).toBeVisible();
    await expect.element(page.getByText("Request req_c4ef8a17")).toBeVisible();
    await page.getByRole("button", { name: "Hide details" }).click();
    await expect.element(page.getByText("Request req_c4ef8a17")).not.toBeInTheDocument();
  });

  it("the actor and record links filter by them, keeping the other filters and dropping the cursor", async () => {
    await show({ search: { action: "staff", before: 900 } });
    await row(893).getByRole("link", { name: "Priya Shah (H-002)" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({ action: "staff", person: PRIYA_ID });
    await row(891).getByRole("link", { name: "Claim c52b8f40…" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({
      action: "staff",
      type: "claim",
      id: "c52b8f40-1111",
    });
  });
});

describe("filters", () => {
  it("Person: picking a staff member filters by them", async () => {
    await show();
    await page.getByRole("button", { name: "Person Anyone" }).click();
    const lee = page.getByRole("button", { name: /Lee Wong \(H-007\)/ });
    await expect.element(lee.getByText("Deactivated")).toBeVisible();
    await page.getByRole("button", { name: "Priya Shah (H-002)", exact: true }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({ person: PRIYA_ID });
  });

  it("Person: Find sends the email and filters by the returned id only", async () => {
    actions.findPerson.mockResolvedValue({ userId: CUSTOMER_ID });
    await show();
    await page.getByRole("button", { name: "Person Anyone" }).click();
    await page.getByLabelText("Customer by email").fill(" Jane@Example.com ");
    await page.getByRole("button", { name: "Find" }).click();
    // The server trims and lowercases; the browser's email field may trim first
    expect(actions.findPerson).toHaveBeenCalledWith(
      expect.stringMatching(/^\s*Jane@Example\.com\s*$/),
    );
    await vi.waitFor(() => expect(onNavigate).toHaveBeenLastCalledWith({ person: CUSTOMER_ID }));
    expect(JSON.stringify(onNavigate.mock.calls)).not.toContain("example.com");
  });

  it.each([
    ["not_found", "No account uses that email."],
    ["rate_limited", "Too many lookups. Try again later."],
  ] as const)("Person: %s shows its message on the field", async (error, message) => {
    actions.findPerson.mockResolvedValue({ error });
    await show();
    await page.getByRole("button", { name: "Person Anyone" }).click();
    await page.getByLabelText("Customer by email").fill("nobody@example.com");
    await page.getByRole("button", { name: "Find" }).click();
    await expect.element(page.getByText(message)).toBeVisible();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("Person: Escape closes the picker and returns focus to it", async () => {
    await show();
    const trigger = page.getByRole("button", { name: "Person Anyone" });
    await trigger.click();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByLabelText("Customer by email")).not.toBeInTheDocument();
    await expect.element(trigger).toHaveFocus();
  });

  it("Action groups by area; picking an area filters by it", async () => {
    await show();
    const select = page.getByLabelText("Action");
    const groups = [...select.element().querySelectorAll("optgroup")].map((g) => g.label);
    expect(groups).toContain("staff");
    await select.selectOptions("All staff actions");
    expect(onNavigate).toHaveBeenLastCalledWith({ action: "staff" });
    await select.selectOptions("staff.deactivated");
    expect(onNavigate).toHaveBeenLastCalledWith({ action: "staff.deactivated" });
  });

  it("Record id and the days apply on Enter, each keeping what was applied before", async () => {
    await show({ search: { type: "user" } });
    await page.getByLabelText("Record id").fill("71a2c8d9");
    await userEvent.keyboard("{Enter}");
    expect(onNavigate).toHaveBeenLastCalledWith({ type: "user", id: "71a2c8d9" });
    await page.getByLabelText("From").fill("2026-12-03");
    await userEvent.keyboard("{Enter}");
    // The URL hasn't caught up yet (the mock doesn't re-render): the id applied a moment ago stays
    expect(onNavigate).toHaveBeenLastCalledWith({
      type: "user",
      id: "71a2c8d9",
      from: "2026-12-03",
    });
  });

  it("a bad day says how to write it and isn't sent", async () => {
    await show();
    await page.getByLabelText("To").fill("2026-13-40");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Use yyyy-mm-dd, e.g. 2026-12-03.")).toBeVisible();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("a day typed then a select changed keeps both (the blur applies first)", async () => {
    await show();
    await page.getByLabelText("From").fill("2026-12-03");
    // Leaving the field applies it; the URL hasn't caught up when the select changes
    await userEvent.tab();
    expect(onNavigate).toHaveBeenLastCalledWith({ from: "2026-12-03" });
    await page.getByLabelText("Action").selectOptions("All staff actions");
    expect(onNavigate).toHaveBeenLastCalledWith({ from: "2026-12-03", action: "staff" });
  });

  it("changing the record type clears the id, which belonged to the old type", async () => {
    await show({ search: { type: "claim", id: "c1" } });
    await page.getByLabelText("Record", { exact: true }).selectOptions("Policy");
    expect(onNavigate).toHaveBeenLastCalledWith({ type: "policy" });
  });

  it("Record id waits for a record type", async () => {
    await show();
    await expect.element(page.getByLabelText("Record id")).toBeDisabled();
  });

  it("shows a chip per filter, each removable", async () => {
    await show({
      search: {
        person: PRIYA_ID,
        action: "staff",
        type: "user",
        id: PRIYA_ID,
        from: "2026-12-03",
        to: "2026-12-04",
      },
      personLabel: people[1]!,
    });
    for (const chip of [
      "Priya Shah (H-002)",
      "staff",
      "User · 71a2c8d9…",
      "From 3 Dec 2026",
      "To 4 Dec 2026",
    ]) {
      await expect.element(page.getByRole("button", { name: `Remove ${chip}` })).toBeVisible();
    }
    await page.getByRole("button", { name: "Remove staff" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({
      person: PRIYA_ID,
      type: "user",
      id: PRIYA_ID,
      from: "2026-12-03",
      to: "2026-12-04",
    });
  });

  it("draws chips light, as the frames do, not as a selected toggle", async () => {
    await show({ search: { action: "staff" } });
    const chip = page.getByRole("button", { name: "Remove staff" }).element().closest(".kb-tag")!;
    expect(chip.classList.contains("kb-tag--selected")).toBe(false);
    expect(chip.classList.contains("audit-chip")).toBe(true);
  });

  it("a customer's chip reads Customer account and a short id", async () => {
    await show({
      search: { person: CUSTOMER_ID },
      personLabel: { userId: CUSTOMER_ID, kind: "customer", label: "Customer", deactivated: false },
    });
    await expect
      .element(page.getByRole("button", { name: "Remove Customer account 51b8a9c0…" }))
      .toBeVisible();
  });

  it("on a phone, the filters fold behind Filters with a count", async () => {
    await show({ search: { action: "staff", from: "2026-12-03" }, width: 390 });
    await expect.element(page.getByLabelText("Action")).not.toBeVisible();
    await page.getByRole("button", { name: "Filters (2)" }).click();
    await expect.element(page.getByLabelText("Action")).toBeVisible();
  });
});

describe("links and failures", () => {
  it("a ctrl-click on a row link is left to the browser (a new tab)", async () => {
    await show();
    await row(893)
      .getByRole("link", { name: "Priya Shah (H-002)" })
      .click({ modifiers: ["ControlOrMeta"] });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("Verify says so when the check itself fails", async () => {
    actions.verify.mockRejectedValue(new Error("network"));
    await show();
    await page.getByRole("button", { name: "Verify chain" }).click();
    await expect
      .element(page.getByText("We couldn’t run the check. Try again in a minute."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Verify chain" })).toBeEnabled();
  });

  it("Find says so when the lookup itself fails", async () => {
    actions.findPerson.mockRejectedValue(new Error("network"));
    await show();
    await page.getByRole("button", { name: "Person Anyone" }).click();
    await page.getByLabelText("Customer by email").fill("jane@example.com");
    await page.getByRole("button", { name: "Find" }).click();
    await expect.element(page.getByText("We couldn’t look that up. Try again.")).toBeVisible();
  });

  it("keeps the table's rows and headers on a phone", async () => {
    await show({ width: 390 });
    expect(page.getByRole("columnheader").elements()).toHaveLength(4);
    await expect.element(row(893)).toBeVisible();
    expect(row(893).getByRole("cell").elements()).toHaveLength(4);
  });
});

describe("paging", () => {
  it("the first page has Older only", async () => {
    await show();
    await page.getByRole("button", { name: "Older" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({ before: 890 });
    expect(page.getByRole("button", { name: "Newer" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "Back to newest" }).elements()).toHaveLength(0);
  });

  it("an older page has Newer, Older and Back to newest", async () => {
    await show({
      search: { action: "staff", before: 900 },
      auditPage: { ...firstPage, newer: 893 },
    });
    await page.getByRole("button", { name: "Newer" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({ action: "staff", after: 893 });
    await page.getByRole("button", { name: "Back to newest" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({ action: "staff" });
  });

  it("an empty page says so, with Clear filters and Back to newest", async () => {
    await show({ search: { action: "staff", before: 5 }, auditPage: emptyPage });
    await expect.element(page.getByText("Nothing matches these filters.")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({});
    await page.getByRole("button", { name: "Back to newest" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({ action: "staff" });
  });
});

describe("Verify chain", () => {
  it("shows the last check, then Checking…, then the intact result and refreshes", async () => {
    let finish: (v: unknown) => void = () => {};
    actions.verify.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await show({ check: lastCheck });
    await expect
      .element(page.getByText("Last checked 4 Dec 2026, 14:05 by Rosa Alvarez: intact"))
      .toBeVisible();
    await page.getByRole("button", { name: "Verify chain" }).click();
    await expect.element(page.getByRole("button", { name: "Checking…" })).toBeDisabled();
    finish({
      ok: true,
      rows: 893,
      anchors: 8,
      otherChains: 0,
      checkedAt: new Date("2026-12-04T14:05:00Z"),
    });
    await expect
      .element(
        page.getByText(
          "Chain intact. 893 rows checked, 8 daily anchors match. Checked 4 Dec 2026, 14:05.",
        ),
      )
      .toBeVisible();
    expect(onChanged).toHaveBeenCalled();
  });

  it("a broken chain names the row, and Show row #842 opens it", async () => {
    actions.verify.mockResolvedValue({
      ok: false,
      kind: "chain",
      rowId: 842,
      reason: "hash_mismatch",
      checkedAt: new Date("2026-12-04T14:05:00Z"),
    });
    await show({ search: { action: "staff" } });
    await page.getByRole("button", { name: "Verify chain" }).click();
    await expect
      .element(
        page.getByText("Chain broken at row #842: this row was changed after it was written."),
      )
      .toBeVisible();
    await page.getByRole("button", { name: "Show row #842" }).click();
    expect(onNavigate).toHaveBeenLastCalledWith({ before: 843 });
  });

  it("says when nobody has checked yet", async () => {
    await show();
    await expect.element(page.getByText("Not checked yet")).toBeVisible();
  });
});

describe("no access", () => {
  it("tells a claims handler they don't have access", async () => {
    await page.viewport(1440, 900);
    await renderWithRouter(<NoAuditAccess />, "/admin/audit");
    await expect.element(page.getByText("You don’t have access to the audit log.")).toBeVisible();
  });
});
