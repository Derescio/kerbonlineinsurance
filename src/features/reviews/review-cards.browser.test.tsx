import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { Overview } from "#/features/account/Overview";
import type { ReviewSummary } from "#/server/data/reviews";
import { renderWithRouter } from "#/test/router";

import { LeaveReviewCard } from "./LeaveReviewCard";
import { YourReviewCard } from "./YourReviewCard";

// "Your review" on the policy page (Figma 323:9924–323:11448) and "Leave a review" on the Overview
// (323:9628–323:9748) (6.7, decisions 8 and 9)

const BODY =
  "Someone reversed into me in a car park. I sent photos from my phone the same evening and had the payout within two weeks. Renewal price was fair too.";

const summary = (over: Partial<ReviewSummary> = {}): ReviewSummary => ({
  rating: 4,
  tags: ["price", "claims"],
  title: "Claim sorted fast",
  body: BODY,
  status: "pending",
  moderationReason: null,
  publishedAt: null,
  ...over,
});

const showCard = (review: ReviewSummary | null) =>
  renderWithRouter(
    <YourReviewCard reference="KRB-482913" review={review} shownAs="Jane C." />,
    "/account/policies/KRB-482913",
  );

const card = () => page.getByRole("region", { name: "Your review" });

describe("YourReviewCard", () => {
  it("invites a review when there isn't one", async () => {
    await showCard(null);
    await expect
      .element(card().getByText("How’s your cover going? Tell other customers."))
      .toBeVisible();
    await expect
      .element(card().getByRole("link", { name: "Leave a review" }))
      .toHaveAttribute("href", "/account/policies/KRB-482913/review");
  });

  it("shows a pending review with its stars, tags, title and text", async () => {
    await showCard(summary());
    await expect.element(card().getByText("Waiting for checks")).toBeVisible();
    await expect.element(card().getByRole("img", { name: "4 out of 5 stars" })).toBeVisible();
    await expect.element(card().getByText("Price")).toBeVisible();
    await expect.element(card().getByText("Claims")).toBeVisible();
    await expect.element(card().getByText("Claim sorted fast")).toBeVisible();
    // Cut to two lines by CSS; the whole text is still there
    expect(card().getByText(BODY).element().textContent).toBe(BODY);
    await expect.element(card().getByText("Jane C. · Verified Kerb demo customer")).toBeVisible();
    await expect
      .element(card().getByRole("link", { name: "Edit review" }))
      .toHaveAttribute("href", "/account/policies/KRB-482913/review");
  });

  it("dates a published review and says editing sends it for checks again", async () => {
    await showCard(summary({ status: "published", publishedAt: new Date("2026-10-06T09:00:00Z") }));
    await expect.element(card().getByText("Published 6 Oct 2026")).toBeVisible();
    await expect.element(card().getByText("Editing sends it for checks again.")).toBeVisible();
    await expect.element(card().getByRole("link", { name: "Edit review" })).toBeVisible();
  });

  it("gives a rejected review its reason and Edit and resend", async () => {
    await showCard(summary({ status: "rejected", moderationReason: "Contains personal details" }));
    await expect.element(card().getByText("Not published")).toBeVisible();
    await expect.element(card().getByText("Contains personal details")).toBeVisible();
    await expect.element(card().getByRole("link", { name: "Edit and resend" })).toBeVisible();
  });

  it("falls back to the guidelines line for a rejection with no reason", async () => {
    await showCard(summary({ status: "rejected", moderationReason: null }));
    await expect.element(card().getByText("It didn’t meet our review guidelines.")).toBeVisible();
  });
});

describe("LeaveReviewCard on the Overview", () => {
  it("names the policy and links to its review page", async () => {
    await renderWithRouter(
      <LeaveReviewCard
        prompt={{ reference: "KRB-482913", policyLine: "Volkswagen Golf · KR24 BXL" }}
      />,
      "/account",
    );
    const region = page.getByRole("region", { name: "How are we doing?" });
    await expect
      .element(region.getByText("Tell other customers what it’s like to be insured with Kerb."))
      .toBeVisible();
    await expect.element(region.getByText("Volkswagen Golf · KR24 BXL")).toBeVisible();
    await expect
      .element(region.getByRole("link", { name: "Leave a review" }))
      .toHaveAttribute("href", "/account/policies/KRB-482913/review");
  });

  it("is on the Overview only when there's a policy to review", async () => {
    const props = {
      name: "Jane Carter",
      policies: [],
      nextPayment: { kind: "none" as const },
      now: new Date(Date.UTC(2026, 11, 2, 10)),
    };
    const { screen } = await renderWithRouter(
      <Overview
        {...props}
        reviewPrompt={{ reference: "KRB-482913", policyLine: "Volkswagen Golf · KR24 BXL" }}
      />,
      "/account",
    );
    await expect.element(page.getByRole("region", { name: "How are we doing?" })).toBeVisible();
    await screen.unmount();
    await renderWithRouter(<Overview {...props} reviewPrompt={null} />, "/account");
    await expect.element(page.getByText("Your policies").first()).toBeVisible();
    expect(page.getByRole("region", { name: "How are we doing?" }).elements()).toHaveLength(0);
  });
});
