import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import type { SubmittedView } from "#/server/data/claims";
import { renderWithRouter } from "#/test/router";

import { carOption } from "./claims.fixtures";
import { SubmittedPage } from "./SubmittedPage";

// The Submitted page (6.5, decision 9; Figma 293:13845, 293:14094): no stepper, no timeline (6.6).

const claim: SubmittedView = {
  reference: "KRB-C-20931",
  product: "car",
  incidentType: "collision",
  policy: carOption,
  excessPence: 35_000,
  submittedAt: new Date("2026-11-30T17:58:00Z"),
};

describe("SubmittedPage", () => {
  it("shows the reference, what happens next, the summary and Back to claims", async () => {
    await renderWithRouter(
      <SubmittedPage claim={claim} />,
      "/account/claims/KRB-C-20931/submitted",
    );
    await expect.element(page.getByText("Claim KRB-C-20931")).toBeVisible();
    await expect
      .element(page.getByRole("heading", { level: 1 }))
      .toHaveTextContent("We’ve received your claim");
    await expect
      .element(
        page.getByText(
          "We’ll email you at each step. An assessor normally reviews it within 1–2 working days.",
        ),
      )
      .toBeVisible();
    const summary = page.getByRole("region", { name: "Claim summary" });
    await expect.element(summary.getByText("1–2 working days")).toBeVisible();
    await expect.element(summary.getByText("£350")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Back to claims" }))
      .toHaveAttribute("href", "/account/claims");
    await expect
      .element(page.getByRole("navigation", { name: "Claim progress" }))
      .not.toBeInTheDocument();
  });

  it("Track your claim links to the claim page (6.6)", async () => {
    await renderWithRouter(
      <SubmittedPage claim={claim} />,
      "/account/claims/KRB-C-20931/submitted",
    );
    await expect
      .element(page.getByRole("link", { name: "Track your claim" }))
      .toHaveAttribute("href", "/account/claims/KRB-C-20931");
  });
});
