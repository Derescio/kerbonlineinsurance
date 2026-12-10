import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import {
  adminConsole,
  handlerConsole,
  noToolsConsole,
  NOW,
  uploaderConsole,
} from "./console.fixtures";
import { StaffConsole, type StaffTool } from "./StaffConsole";
import type { StaffConsoleData } from "./types";

// The staff console layout (6.8, decision 2; Figma 184:3886, 338:11040 and 338:14345)

const onLogOut = vi.fn();

beforeEach(() => {
  onLogOut.mockReset().mockResolvedValue(null);
});

async function show(
  data: StaffConsoleData = adminConsole,
  width = 1440,
  current: StaffTool = "reviews",
) {
  await page.viewport(width, 900);
  return renderWithRouter(
    <StaffConsole data={data} current={current} now={NOW} onLogOut={onLogOut}>
      <h1>Reviews</h1>
    </StaffConsole>,
    "/admin/reviews",
  );
}

describe("the sidebar", () => {
  it("shows kerb ops and the nav links, Reviews with its badge as the current page", async () => {
    await show();
    await expect.element(page.getByRole("img", { name: "Kerb ops" }).first()).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    expect(nav.getByRole("link").elements()).toHaveLength(6);
    const reviews = nav.getByRole("link", { name: "Reviews 12 waiting" });
    await expect.element(reviews).toHaveAttribute("href", "/admin/reviews");
    // The name above carries the badge: "12" shown, " waiting" for screen readers
    await expect.element(reviews).toHaveAttribute("aria-current", "page");
  });

  it("shows Staff under Reviews, marked as the current page on the staff page (6.8b)", async () => {
    await show(adminConsole, 1440, "staff");
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    const links = nav.getByRole("link").elements();
    expect(links.map((l) => l.textContent?.trim())).toEqual([
      "Claims 7 unassigned",
      "Referrals 5 waiting",
      "Imports",
      "Reviews 12 waiting",
      "Staff",
      "Audit log",
    ]);
    const staff = nav.getByRole("link", { name: "Staff", exact: true });
    await expect.element(staff).toHaveAttribute("href", "/admin/users");
    await expect.element(staff).toHaveAttribute("aria-current", "page");
  });

  it("shows no Staff link without staff access", async () => {
    await show({ ...adminConsole, nav: { ...adminConsole.nav, staff: null } });
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    await expect
      .element(nav.getByRole("link", { name: "Staff", exact: true }))
      .not.toBeInTheDocument();
  });

  it("shows Audit log after Staff, marked as the current page on the audit page (6.8c)", async () => {
    await show(adminConsole, 1440, "audit");
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    const audit = nav.getByRole("link", { name: "Audit log", exact: true });
    await expect.element(audit).toHaveAttribute("href", "/admin/audit");
    await expect.element(audit).toHaveAttribute("aria-current", "page");
  });

  it("shows no Audit log link without audit access", async () => {
    await show({ ...adminConsole, nav: { ...adminConsole.nav, audit: null } });
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    await expect
      .element(nav.getByRole("link", { name: "Audit log", exact: true }))
      .not.toBeInTheDocument();
  });

  it("shows Imports after Referrals, marked as the current page on the imports page (6.12)", async () => {
    await show(adminConsole, 1440, "imports");
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    const imports = nav.getByRole("link", { name: "Imports", exact: true });
    await expect.element(imports).toHaveAttribute("href", "/staff/imports");
    await expect.element(imports).toHaveAttribute("aria-current", "page");
  });

  it("shows a data uploader only Imports (6.12)", async () => {
    await show(uploaderConsole, 1440, "imports");
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    expect(
      nav
        .getByRole("link")
        .elements()
        .map((l) => l.textContent?.trim()),
    ).toEqual(["Imports"]);
    await expect.element(page.getByText("Data uploader", { exact: true })).toBeVisible();
  });

  it("shows the person, their role and Log out", async () => {
    await show();
    await expect.element(page.getByText("Rosa Alvarez")).toBeVisible();
    await expect.element(page.getByText("Admin", { exact: true })).toBeVisible();
    await expect.element(page.getByText("RA", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Log out" }).click();
    expect(onLogOut).toHaveBeenCalledOnce();
  });

  it("says so in a toast when logging out fails", async () => {
    onLogOut.mockResolvedValue("We couldn’t log you out. Try again in a minute.");
    await show();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect.element(page.getByText("Still signed in")).toBeVisible();
  });

  it("a handler's nav is Claims then Referrals (6.11)", async () => {
    await show(handlerConsole, 1440, "referrals");
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    expect(
      nav
        .getByRole("link")
        .elements()
        .map((l) => l.textContent?.trim()),
    ).toEqual(["Claims 7 unassigned", "Referrals 5 waiting"]);
    const referrals = nav.getByRole("link", { name: "Referrals 5 waiting" });
    await expect.element(referrals).toHaveAttribute("href", "/staff/referrals");
    await expect.element(referrals).toHaveAttribute("aria-current", "page");
  });

  it("shows no Referrals badge with nothing waiting (6.11)", async () => {
    await show({ ...handlerConsole, nav: { ...handlerConsole.nav, referrals: { waiting: 0 } } });
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    await expect.element(nav.getByRole("link", { name: "Referrals", exact: true })).toBeVisible();
  });

  it("nav shows Claims first with its badge for a handler (6.10)", async () => {
    await show(
      { ...handlerConsole, nav: { ...handlerConsole.nav, referrals: null } },
      1440,
      "claims",
    );
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    expect(nav.getByRole("link").elements()).toHaveLength(1);
    const claims = nav.getByRole("link", { name: "Claims 7 unassigned" });
    await expect.element(claims).toHaveAttribute("href", "/staff/claims");
    await expect.element(claims).toHaveAttribute("aria-current", "page");
  });

  it("shows no badge with nothing unassigned (6.10)", async () => {
    await show({
      ...handlerConsole,
      nav: { ...handlerConsole.nav, claims: { unassigned: 0, canAssign: false } },
    });
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    await expect.element(nav.getByRole("link", { name: "Claims", exact: true })).toBeVisible();
  });

  it("lists no tools for someone who may use none of them", async () => {
    await show(noToolsConsole);
    const nav = page.getByRole("navigation", { name: "Staff tools" });
    await expect.element(nav).toBeInTheDocument();
    expect(nav.getByRole("link").elements()).toHaveLength(0);
    await expect.element(page.getByText("Claims handler")).toBeVisible();
  });

  it("dates the page in London", async () => {
    await show();
    await expect.element(page.getByText("Wednesday 2 December 2026")).toBeVisible();
  });

  it("renders the page inside main", async () => {
    await show();
    await expect
      .element(page.getByRole("main").getByRole("heading", { name: "Reviews" }))
      .toBeVisible();
  });
});

describe("on a phone", () => {
  it("swaps the sidebar for a top bar with Menu", async () => {
    await show(adminConsole, 390);
    await expect
      .element(page.getByRole("navigation", { name: "Staff tools" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Menu" })).toBeVisible();
  });

  it("opens the menu as a sheet with focus on Close, and Escape returns focus to Menu", async () => {
    await show(adminConsole, 390);
    const menu = page.getByRole("button", { name: "Menu" });
    await menu.click();
    const sheet = page.getByRole("dialog", { name: "Menu" });
    await expect.element(sheet).toBeVisible();
    await expect.element(sheet.getByRole("button", { name: "Close" })).toHaveFocus();
    await expect
      .element(sheet.getByRole("link", { name: "Reviews 12 waiting" }))
      .toHaveAttribute("aria-current", "page");
    await expect.element(sheet.getByText("Rosa Alvarez")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(sheet).not.toBeInTheDocument();
    await expect.element(menu).toHaveFocus();
  });

  it("closes the sheet with Close", async () => {
    await show(adminConsole, 390);
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "Close" }).click();
    await expect.element(page.getByRole("dialog", { name: "Menu" })).not.toBeInTheDocument();
  });
});
