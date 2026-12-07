import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import type { ClaimProduct } from "#/features/claims/incident";
import { renderWithRouter } from "#/test/router";

import { ClaimQueue, type ClaimQueueProps } from "./ClaimQueue";
import { fakeActions, handlers, minePage, NOW, unassignedPage } from "./claims-console.fixtures";
import { NoClaimAccess } from "./NoClaimAccess";

// The staff claims queue (6.10, decisions 4–7; frames 367:16041 to 367:16990)

async function show(over: Partial<ClaimQueueProps> = {}, width = 1440) {
  await page.viewport(width, 900);
  return renderWithRouter(
    <ClaimQueue
      owner="unassigned"
      status="open"
      counts={{ unassigned: 4, mine: 2 }}
      first={unassignedPage}
      handlers={null}
      actions={fakeActions()}
      now={NOW}
      {...over}
    />,
    "/staff/claims",
  );
}

describe("the queue", () => {
  it("tabs show Unassigned and Mine counts", async () => {
    await show();
    const tabs = page.getByRole("navigation", { name: "Whose claims" });
    const unassigned = tabs.getByRole("link", { name: "Unassigned 4" });
    await expect.element(unassigned).toHaveAttribute("aria-current", "page");
    await expect
      .element(tabs.getByRole("link", { name: "Mine 2" }))
      .toHaveAttribute("href", "/staff/claims?owner=mine");
    await expect.element(tabs.getByRole("link", { name: "Everyone" })).toBeVisible();
  });

  it("a handler has no Handler select", async () => {
    await show();
    await expect.element(page.getByRole("combobox", { name: "Handler" })).not.toBeInTheDocument();
  });

  it("an admin has a Handler select, and a handler's claims count as Everyone", async () => {
    await show({ handlers, owner: "H-004", first: minePage });
    const select = page.getByRole("combobox", { name: "Handler" });
    await expect.element(select).toHaveValue("H-004");
    await expect
      .element(page.getByRole("link", { name: "Everyone" }))
      .toHaveAttribute("aria-current", "page");
  });

  it("rows show reference, product and policy, customer, status label, handler or Unassigned, sent time and age", async () => {
    await show();
    const first = page.getByRole("row").nth(1);
    await expect
      .element(first.getByRole("link", { name: "KRB-C-00038" }))
      .toHaveAttribute("href", "/staff/claims/KRB-C-00038");
    await expect.element(first.getByText("Car · Collision or vehicle damage")).toBeVisible();
    await expect.element(first.getByText("KR24 BXL · Volkswagen Golf")).toBeVisible();
    await expect.element(first.getByText("Jane Carter")).toBeVisible();
    await expect.element(first.getByText("Received")).toBeVisible();
    await expect.element(first.getByText("Unassigned")).toBeVisible();
    await expect.element(first.getByText("Sent 1 Dec, 09:12")).toBeVisible();
    await expect.element(first.getByText("5 days")).toBeVisible();
    await expect.element(page.getByRole("row").nth(3).getByText("Being assessed")).toBeVisible();
    await expect.element(page.getByRole("row").nth(4).getByText("yesterday")).toBeVisible();
  });

  it("flags show New message and New files", async () => {
    await show();
    await expect.element(page.getByRole("row").nth(2).getByText("New files")).toBeVisible();
    await expect.element(page.getByRole("row").nth(3).getByText("New message")).toBeVisible();
  });

  it("Show more claims appends the next page", async () => {
    const more = fakeActions({ loadMore: () => Promise.resolve(minePage) });
    await show({ actions: more, first: { ...unassignedPage, next: { at: "x", id: "y" } } });
    await page.getByRole("button", { name: "Show more claims" }).click();
    await expect.element(page.getByRole("link", { name: "KRB-C-00042" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Show more claims" }))
      .not.toBeInTheDocument();
  });

  it("empty Unassigned and no-match states, with Clear filters", async () => {
    await show({ first: { rows: [], next: null } });
    await expect
      .element(
        page.getByText("No unassigned claims. New claims appear here when customers send them."),
      )
      .toBeVisible();
    await show({ first: { rows: [], next: null }, status: "declined", owner: "mine" });
    await expect.element(page.getByText("No claims match these filters.")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Clear filters" }))
      .toHaveAttribute("href", "/staff/claims");
  });

  it("a seeded business claim shows without breaking the queue", async () => {
    const business = {
      ...unassignedPage.rows[0]!,
      id: "b1",
      reference: "KRB-C-00099",
      product: "business" as ClaimProduct,
      incidentType: "theft" as const,
    };
    await show({ first: { rows: [business], next: null } });
    await expect.element(page.getByText(/^Business · /)).toBeVisible();
  });

  it("choosing a handler filters the queue to them", async () => {
    const { router } = await show({ handlers });
    await page.getByRole("combobox", { name: "Handler" }).selectOptions("H-007");
    await vi.waitFor(() => expect(router.state.location.href).toBe("/staff/claims?owner=H-007"));
  });

  it("Anyone can be chosen again after picking a handler (preview check)", async () => {
    const { router } = await show({ handlers, owner: "H-004", first: minePage });
    const select = page.getByRole("combobox", { name: "Handler" });
    await expect.element(select.getByRole("option", { name: "Anyone" })).not.toBeDisabled();
    await select.selectOptions("Anyone");
    await vi.waitFor(() => expect(router.state.location.href).toBe("/staff/claims?owner=all"));
  });

  it("the status pill keeps its own width (preview check)", async () => {
    await show();
    const pill = page.getByRole("row").nth(1).getByText("Received").element();
    expect(getComputedStyle(pill).display).not.toBe("block");
  });

  it("a claim sent in another year shows the year (preview check)", async () => {
    const old = { ...unassignedPage.rows[0]!, submittedAt: new Date("2016-12-09T05:32:00Z") };
    await show({ first: { rows: [old], next: null } });
    await expect.element(page.getByText("Sent 9 Dec 2016, 05:32")).toBeVisible();
  });

  it("choosing a status filters the queue", async () => {
    const { router } = await show();
    await page.getByRole("combobox", { name: "Status" }).selectOptions("declined");
    await vi.waitFor(() =>
      expect(router.state.location.href).toBe("/staff/claims?status=declined"),
    );
  });

  it("no-access card", async () => {
    await renderWithRouter(<NoClaimAccess />, "/staff/claims");
    await expect.element(page.getByText("You don’t have access to claims.")).toBeVisible();
  });

  it("at 390px rows become cards and filters fold behind Filters (n)", async () => {
    await show({ status: "declined" }, 390);
    const toggle = page.getByRole("button", { name: "Filters (1)" });
    await expect.element(toggle).toBeVisible();
    // Hidden, so out of the accessibility tree until the toggle opens it
    await expect.element(page.getByRole("combobox", { name: "Status" })).not.toBeInTheDocument();
    await toggle.click();
    await expect.element(page.getByRole("combobox", { name: "Status" })).toBeVisible();
  });
});
