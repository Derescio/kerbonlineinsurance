import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { ClaimsCentre } from "./ClaimsCentre";
import { centre } from "./claims.fixtures";

// The Claims centre (6.4, decision 9), against a mocked delete.

const fns = vi.hoisted(() => ({ deleteMyClaimDraftFn: vi.fn() }));
vi.mock("./server", () => fns);

beforeEach(() => {
  fns.deleteMyClaimDraftFn.mockReset();
});

const show = (data = centre, saved: "draft" | null = null) =>
  renderWithRouter(<ClaimsCentre centre={data} saved={saved} />, "/account/claims");

describe("ClaimsCentre", () => {
  it("leads with the Figma heading and a card per policy you can claim on", async () => {
    await show();
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("We’ll help you get back on track.");
    await expect.element(page.getByText("KR24 BXL · Volkswagen Golf").first()).toBeVisible();
    await expect.element(page.getByText("Covered until 14 Mar 2027")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Start a new claim" }))
      .toHaveAttribute("href", "/account/claims/new");
  });

  it("shows a draft card with Started and Continue your claim, linking to the right step", async () => {
    await show();
    const drafts = page.getByRole("region", { name: "Your claims in progress" });
    await expect.element(drafts.getByText(/Started 28 Nov 2026/)).toBeVisible();
    // Neutral, not warning: the warning badge's amber on cream is 4.33:1, under AA (E2E axe)
    await expect
      .element(drafts.getByText("Draft", { exact: true }))
      .not.toHaveClass(/kb-badge--warning/);
    await expect
      .element(drafts.getByRole("link", { name: "Continue your claim" }))
      .toHaveAttribute("href", "/account/claims/KRB-C-04821/what-happened");

    await show({ ...centre, drafts: [{ ...centre.drafts[0]!, hasDetails: false }] });
    await expect
      .element(page.getByRole("link", { name: "Continue your claim" }).last())
      .toHaveAttribute("href", "/account/claims/KRB-C-04821/incident");
  });

  it("Delete draft asks first, then removes the card and toasts Draft deleted", async () => {
    fns.deleteMyClaimDraftFn.mockResolvedValue({ ok: true, data: { deleted: true } });
    await show();
    await userEvent.click(page.getByRole("button", { name: "Delete draft" }));
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByText("Delete this draft claim? You can’t undo this."))
      .toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Delete draft" }));
    expect(fns.deleteMyClaimDraftFn).toHaveBeenCalledWith({
      data: { input: { reference: "KRB-C-04821" }, idempotencyKey: expect.any(String) },
    });
    await expect.element(page.getByText("Draft deleted.")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Continue your claim" }))
      .not.toBeInTheDocument();
  });

  it("Keep it closes the dialog without deleting", async () => {
    await show();
    await userEvent.click(page.getByRole("button", { name: "Delete draft" }));
    await userEvent.click(page.getByRole("button", { name: "Keep it" }));
    expect(fns.deleteMyClaimDraftFn).not.toHaveBeenCalled();
    await expect.element(page.getByRole("link", { name: "Continue your claim" })).toBeVisible();
  });

  it("links open and past claims to their pages, with the policy, Updated date, badge and New message (6.6)", async () => {
    await show();
    const progress = page.getByRole("region", { name: "Your claims in progress" });
    const open = progress.getByRole("link", { name: /KRB-C-20931/ });
    await expect.element(open).toHaveAttribute("href", "/account/claims/KRB-C-20931");
    await expect.element(open.getByText("14 Elm Road · Leeds")).toBeVisible();
    await expect.element(open.getByText("Updated 26 Sep")).toBeVisible();
    await expect.element(open.getByText("Being assessed")).toBeVisible();
    await expect.element(open.getByText("New message")).toBeVisible();

    const past = page.getByRole("region", { name: "Past claims" });
    const old = past.getByRole("link", { name: /KRB-C-19682/ });
    await expect.element(old).toHaveAttribute("href", "/account/claims/KRB-C-19682");
    await expect.element(old.getByText("Paid")).toBeVisible();
    await expect.element(old.getByText("KR24 BXL · Volkswagen Golf")).toBeVisible();
    await expect.element(old.getByText("New message")).not.toBeInTheDocument();
  });

  it("Before you start opens with the 999 line", async () => {
    await show();
    const before = page.getByRole("region", { name: "Before you start" });
    await expect
      .element(before.getByRole("paragraph").first())
      .toHaveTextContent("If anyone is hurt or in danger, call 999 first.");
  });

  it("with no eligible policy, the ended-policy line replaces Start a new claim", async () => {
    await show({ ...centre, eligiblePolicies: [], drafts: [] });
    await expect
      .element(page.getByText("To claim on a policy that has ended, call us."))
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Start a new claim" }))
      .not.toBeInTheDocument();
  });

  // Fix after 6.4: a policy bought for tomorrow isn't one that has ended
  it("with a policy that hasn't started yet, says when claims open instead", async () => {
    await show({ ...centre, eligiblePolicies: [], drafts: [], nextStartsOn: "2026-12-18" });
    await expect
      .element(page.getByText("Your policy starts on 18 Dec 2026. You can make a claim from then."))
      .toBeVisible();
    await expect.element(page.getByText(/has ended/)).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("link", { name: "Start a new claim" }))
      .not.toBeInTheDocument();
  });

  it("with no policy at all, offers a quote", async () => {
    await show({ ...centre, eligiblePolicies: [], drafts: [], hasPolicies: false });
    await expect.element(page.getByText(/You need a Kerb policy to make a claim/)).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Get a quote" }))
      .toHaveAttribute("href", "/quote");
    await expect.element(page.getByText(/has ended/)).not.toBeInTheDocument();
  });

  it("Continue your claim links to documents for a complete draft and to what-happened otherwise (6.5)", async () => {
    const complete = { ...centre.drafts[0]!, detailsComplete: true };
    const partial = { ...centre.drafts[0]!, reference: "KRB-C-00007", detailsComplete: false };
    await show({ ...centre, drafts: [complete, partial] });
    const links = page.getByRole("link", { name: "Continue your claim" });
    await expect
      .element(links.nth(0))
      .toHaveAttribute("href", `/account/claims/${complete.reference}/documents`);
    await expect
      .element(links.nth(1))
      .toHaveAttribute("href", "/account/claims/KRB-C-00007/what-happened");
  });
});
