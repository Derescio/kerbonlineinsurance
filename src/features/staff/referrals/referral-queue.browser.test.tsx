import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { NoReferralAccess } from "./NoReferralAccess";
import { ReferralQueue, type ReferralQueueProps } from "./ReferralQueue";
import {
  approvedPage,
  declinedPage,
  fakeActions,
  morePage,
  NOW,
  waitingPage,
} from "./referrals.fixtures";

// The staff referral queue (6.11, decisions 1–6; frames 370:23620 to 370:25054, 370:28142)

async function show(over: Partial<ReferralQueueProps> = {}, width = 1440) {
  await page.viewport(width, 900);
  return renderWithRouter(
    <ReferralQueue
      status="waiting"
      product="all"
      waiting={5}
      first={waitingPage}
      actions={fakeActions()}
      now={NOW}
      {...over}
    />,
    "/staff/referrals",
  );
}

describe("the referral queue", () => {
  it("status tabs with the waiting count", async () => {
    await show();
    const tabs = page.getByRole("navigation", { name: "Referral status" });
    await expect
      .element(tabs.getByRole("link", { name: "Waiting 5" }))
      .toHaveAttribute("aria-current", "page");
    await expect
      .element(tabs.getByRole("link", { name: "Approved" }))
      .toHaveAttribute("href", "/staff/referrals?status=approved");
    await expect
      .element(tabs.getByRole("link", { name: "Declined" }))
      .toHaveAttribute("href", "/staff/referrals?status=declined");
  });

  it("rows show the reference and item, risk, customer, staff reason, cover and price, referred time and age, Bundle tag", async () => {
    await show();
    const first = page.getByRole("row").nth(1);
    await expect
      .element(first.getByRole("link", { name: "KRB-Q-10412 · Car" }))
      .toHaveAttribute("href", "/staff/referrals/KRB-Q-10412/car");
    await expect.element(first.getByText("Porsche 911 Carrera · KR23 PZX")).toBeVisible();
    await expect.element(first.getByText("Marcus Hale")).toBeVisible();
    await expect
      .element(first.getByText("Insurance group 50, above the referral line of 40"))
      .toBeVisible();
    await expect.element(first.getByText("Comprehensive · £2,184.00")).toBeVisible();
    await expect.element(first.getByText("Referred 1 Dec, 09:12")).toBeVisible();
    await expect.element(first.getByText("6 days")).toBeVisible();
    const bundle = page.getByRole("row").nth(2);
    await expect
      .element(bundle.getByRole("link", { name: "KRB-Q-10433 · Home" }))
      .toHaveAttribute("href", "/staff/referrals/KRB-Q-10433/home");
    await expect.element(bundle.getByText("Bundle", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("row").nth(3).getByRole("link", { name: "KRB-Q-10461 · Business" }))
      .toBeVisible();
  });

  it("keeps the quote and its product on one line (preview check)", async () => {
    await show();
    const link = page.getByRole("link", { name: "KRB-Q-10412 · Car" }).element();
    expect(getComputedStyle(link).whiteSpace).toBe("nowrap");
  });

  it("searches by customer or quote, keeping the other filters (preview check)", async () => {
    await show({ status: "approved", product: "car", q: "Taurrean", first: approvedPage });
    const search = page.getByRole("search", { name: "Find a referral" });
    const box = search.getByRole("searchbox", { name: "Customer name or quote" });
    await expect.element(box).toHaveValue("Taurrean");
    const form = search.element() as HTMLFormElement;
    expect(form.getAttribute("action")).toBe("/staff/referrals");
    const hidden = Object.fromEntries(
      [...form.querySelectorAll<HTMLInputElement>('input[type="hidden"]')].map((i) => [
        i.name,
        i.value,
      ]),
    );
    expect(hidden).toEqual({ status: "approved", product: "car" });
    await expect
      .element(search.getByRole("link", { name: "Clear search" }))
      .toHaveAttribute("href", "/staff/referrals?status=approved&product=car");
  });

  it("Show more keeps the search", async () => {
    const actions = fakeActions();
    await show({ actions, q: "Hale" });
    await page.getByRole("button", { name: "Show more referrals" }).click();
    expect(actions.loadMore).toHaveBeenCalledWith("waiting", "all", waitingPage.next, "Hale");
  });

  it("Over 30 days chip", async () => {
    await show({ first: morePage });
    await expect.element(page.getByText("Over 30 days")).toBeVisible();
  });

  it("decided rows show outcome, loading or code, who and when", async () => {
    await show({ status: "approved", first: approvedPage });
    await expect.element(page.getByText("Approved +15% · Sam Patel · 5 Dec")).toBeVisible();
    await show({ status: "declined", first: declinedPage });
    await expect
      .element(page.getByText("Declined · Past claims · Rosa Alvarez · 4 Dec"))
      .toBeVisible();
  });

  it("Show more referrals appends", async () => {
    const actions = fakeActions();
    await show({ actions });
    await page.getByRole("button", { name: "Show more referrals" }).click();
    await expect.element(page.getByRole("link", { name: "KRB-Q-10102 · Car" })).toBeVisible();
    expect(actions.loadMore).toHaveBeenCalledWith("waiting", "all", waitingPage.next, "");
    await expect
      .element(page.getByRole("button", { name: "Show more referrals" }))
      .not.toBeInTheDocument();
  });

  it("product select lists every product", async () => {
    await show();
    const select = page.getByRole("combobox", { name: "Product" });
    await expect.element(select).toHaveValue("all");
    const options = select.element().querySelectorAll("option");
    expect([...options].map((o) => o.textContent)).toEqual([
      "All products",
      "Car",
      "Home",
      "Business",
    ]);
  });

  it("empty and no-match states with Clear filters", async () => {
    await show({ first: { rows: [], next: null }, waiting: 0 });
    await expect
      .element(page.getByText("No referrals waiting. Quotes the rules refer appear here."))
      .toBeVisible();
    await show({ first: { rows: [], next: null }, product: "business" });
    await expect.element(page.getByText("No referrals match these filters.")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Clear filters" }))
      .toHaveAttribute("href", "/staff/referrals");
  });

  it("no-access card", async () => {
    await renderWithRouter(<NoReferralAccess />, "/staff/referrals");
    await expect.element(page.getByText("You don’t have access to referrals.")).toBeVisible();
  });

  it("at 390px rows become cards and filters fold behind Filters (n)", async () => {
    await show({ product: "home" }, 390);
    const toggle = page.getByRole("button", { name: "Filters (1)" });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(page.getByRole("combobox", { name: "Product" })).toBeVisible();
    const cells = page.getByRole("row").nth(1).getByRole("cell").elements();
    expect(getComputedStyle(cells[0]!).display).toBe("block");
  });
});
