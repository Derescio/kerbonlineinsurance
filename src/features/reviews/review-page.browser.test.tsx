import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { ReviewPage, type SaveReview } from "./ReviewPage";
import { myReview, reviewPage } from "./review-page.fixtures";
import { BODY_LONG, BODY_SHORT, RATING_REQUIRED, TITLE_SHORT } from "./schema";

// The review page (6.7, decisions 2, 3, 7 and 8; Figma 319:10662–319:10714)

// Cloudflare's widget doesn't load in tests: a button stands in for "the check passed"
vi.mock("#/features/auth/Turnstile", () => ({
  Turnstile: ({ onToken }: { onToken: (token: string | null) => void }) => (
    <button type="button" onClick={() => onToken("test-token")}>
      Pass robot check
    </button>
  ),
}));

const saved = { ok: true as const, data: { reviewId: "0193a000-0000-7000-8000-000000000001" } };
let save: ReturnType<typeof vi.fn<SaveReview>>;
let onStale: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  sessionStorage.clear();
  save = vi.fn<SaveReview>().mockResolvedValue(saved);
  onStale = vi.fn<() => void>();
});

async function show(review = reviewPage()) {
  return renderWithRouter(
    <ReviewPage
      page={review}
      save={save}
      onStale={onStale}
      photoDeps={{ upload: vi.fn(), remove: vi.fn() }}
    />,
    `/account/policies/${review.policy.reference}/review`,
  );
}

const stars = (n: number) => page.getByRole("radio", { name: n === 1 ? "1 star" : `${n} stars` });
const title = () => page.getByRole("textbox", { name: "Give it a title" });
const body = () => page.getByRole("textbox", { name: "Your review" });
const send = () => page.getByRole("button", { name: "Send review" });

async function fillIn() {
  await stars(4).click();
  await userEvent.fill(title(), "Claim sorted fast");
  await userEvent.fill(body(), "Sent photos the same evening and had the payout in two weeks.");
  await page.getByRole("button", { name: "Pass robot check" }).click();
}

describe("ReviewPage: writing", () => {
  it("shows the heading, the policy and how the review will be shown", async () => {
    await show();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "How’s your car insurance?" }))
      .toBeVisible();
    await expect.element(page.getByText("Review · KRB-482913")).toBeVisible();
    await expect.element(page.getByText("Volkswagen Golf · KR24 BXL")).toBeVisible();
    await expect.element(page.getByText("Car insurance · Active since 12 Mar 2026")).toBeVisible();
    await expect
      .element(page.getByText("Shown as Jane C. · Verified Kerb demo customer"))
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Your policy" }))
      .toHaveAttribute("href", "/account/policies/KRB-482913");
  });

  it("rates with a radio group: arrows move the choice, and the word follows", async () => {
    await show();
    await stars(2).click();
    await expect.element(stars(2)).toBeChecked();
    await expect.element(page.getByTestId("rating-word")).toHaveTextContent("Fair");
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(stars(3)).toBeChecked();
    await expect.element(page.getByTestId("rating-word")).toHaveTextContent("Good");
  });

  it("toggles tags as pressed buttons", async () => {
    await show();
    const claims = page.getByRole("button", { name: "Claims" });
    await expect.element(claims).toHaveAttribute("aria-pressed", "false");
    await claims.click();
    await expect.element(claims).toHaveAttribute("aria-pressed", "true");
  });

  it("shows each field's message and a summary when sent empty", async () => {
    await show();
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await send().click();
    await expect.element(page.getByText("There are 3 things to check")).toBeVisible();
    for (const message of [RATING_REQUIRED, TITLE_SHORT, BODY_SHORT]) {
      expect(page.getByText(message).elements().length).toBeGreaterThanOrEqual(2);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("moves focus to the stars when the rating is missing", async () => {
    await show();
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await send().click();
    await expect.element(stars(1)).toHaveFocus();
  });

  it("counts the review's characters and refuses more than 2,000", async () => {
    await show();
    await expect.element(page.getByText("0 / 2,000")).toBeVisible();
    await stars(5).click();
    await userEvent.fill(title(), "Long one");
    await userEvent.fill(body(), "x".repeat(2001));
    await expect.element(page.getByText("2,001 / 2,000")).toBeVisible();
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await send().click();
    await expect.element(page.getByText(BODY_LONG).first()).toBeVisible();
    expect(save).not.toHaveBeenCalled();
  });

  it("asks you to wait when sent before the check finishes", async () => {
    await show();
    await stars(4).click();
    await userEvent.fill(title(), "Claim sorted fast");
    await userEvent.fill(body(), "Sent photos the same evening and had the payout in two weeks.");
    await send().click();
    await expect
      .element(page.getByText("Wait for the check above to finish, then try again."))
      .toBeVisible();
    expect(save).not.toHaveBeenCalled();
  });

  it("sends once with the tags in the list's order, then thanks you with focus on the heading", async () => {
    await show();
    await page.getByRole("button", { name: "Claims" }).click();
    await page.getByRole("button", { name: "Price" }).click();
    await fillIn();
    await send().click();
    expect(save).toHaveBeenCalledTimes(1);
    const [kind, envelope] = save.mock.calls[0]!;
    expect(kind).toBe("submit");
    expect(envelope.input).toEqual({
      reference: "KRB-482913",
      rating: 4,
      tags: ["price", "claims"],
      title: "Claim sorted fast",
      body: "Sent photos the same evening and had the payout in two weeks.",
      turnstileToken: "test-token",
    });
    const thanks = page.getByRole("heading", { level: 1, name: "Thanks for your review" });
    await expect.element(thanks).toHaveFocus();
    await expect.element(page.getByText("Waiting for checks")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Back to your policy" }))
      .toHaveAttribute("href", "/account/policies/KRB-482913");
    await expect
      .element(page.getByRole("link", { name: "Back to overview" }))
      .toHaveAttribute("href", "/account");
  });

  it("keeps the key after a failed send, so a retry is the same request", async () => {
    save.mockRejectedValueOnce(new Error("network"));
    await show();
    await fillIn();
    await send().click();
    await expect.element(page.getByText("Something went wrong. Please try again.")).toBeVisible();
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await send().click();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![1].idempotencyKey).toBe(save.mock.calls[0]![1].idempotencyKey);
  });

  it("says when the policy already has a review, and reloads the page's data", async () => {
    save.mockResolvedValueOnce({
      ok: false,
      error: { code: "VALIDATION", message: "You've already reviewed this policy.", fields: {} },
    });
    await show();
    await fillIn();
    await send().click();
    await expect.element(page.getByText("You've already reviewed this policy.")).toBeVisible();
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it("shows a failed server check under the widget and asks for it again", async () => {
    save.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Please complete the check and try again.",
        fields: { turnstileToken: "Please complete the check and try again." },
      },
    });
    await show();
    await fillIn();
    await send().click();
    await expect
      .element(page.getByText("Please complete the check and try again.").first())
      .toBeVisible();
    await send().click();
    await expect
      .element(page.getByText("Wait for the check above to finish, then try again."))
      .toBeVisible();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("says so when the limit is reached", async () => {
    save.mockResolvedValueOnce({ ok: false, limited: true });
    await show();
    await fillIn();
    await send().click();
    await expect
      .element(page.getByText("You've sent a lot of reviews. Try again later."))
      .toBeVisible();
  });
});

describe("ReviewPage: title ideas", () => {
  // 6.7b, decisions 1–5; Figma 330:10181
  const ideas = () => page.getByRole("group", { name: "Title ideas", exact: true });
  const idea = (name: string) => ideas().getByRole("button", { name, exact: true });
  const tag = (name: string) => page.getByRole("button", { name, exact: true });

  it("shows no ideas until the stars are picked", async () => {
    await show();
    await tag("Claims").click();
    expect(ideas().elements()).toHaveLength(0);
    await stars(4).click();
    await expect.element(ideas()).toBeVisible();
  });

  it("matches the ideas to the stars and the tags, and changes them as those change", async () => {
    await show();
    await stars(4).click();
    await tag("Claims").click();
    await tag("Price").click();
    expect(
      ideas()
        .getByRole("button")
        .elements()
        .map((b) => b.textContent),
    ).toEqual(["Great price for the cover", "Claim sorted fast", "Cheaper than I expected"]);
    await stars(1).click();
    await expect.element(idea("Too expensive for what you get")).toBeVisible();
    expect(idea("Claim sorted fast").elements()).toHaveLength(0);
  });

  it("fills the title on a tap, clears its error, keeps focus on the idea and shows it pressed", async () => {
    await show();
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await send().click();
    await expect.element(page.getByText("There are 3 things to check")).toBeVisible();
    await stars(4).click();
    await tag("Claims").click();
    await idea("Claim sorted fast").click();
    await expect.element(title()).toHaveValue("Claim sorted fast");
    await expect.element(title()).not.toHaveAttribute("aria-invalid");
    await expect.element(idea("Claim sorted fast")).toHaveFocus();
    await expect.element(idea("Claim sorted fast")).toHaveAttribute("aria-pressed", "true");
    await expect.element(idea("Claim handled well")).toHaveAttribute("aria-pressed", "false");
    await idea("Claim handled well").click();
    await expect.element(title()).toHaveValue("Claim handled well");
  });

  it("works from the keyboard", async () => {
    await show();
    await stars(4).click();
    idea("Really happy with Kerb").element().focus();
    await userEvent.keyboard(" ");
    await expect.element(title()).toHaveValue("Really happy with Kerb");
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect.element(title()).toHaveValue("Would recommend");
  });

  it("hides the ideas once you type your own title, and brings them back when it's cleared", async () => {
    await show();
    await stars(4).click();
    await userEvent.fill(title(), "My own words");
    expect(ideas().elements()).toHaveLength(0);
    await userEvent.fill(title(), "   ");
    await expect.element(ideas()).toBeVisible();
  });

  it("keeps a chosen idea's title when the stars change, and offers new ideas", async () => {
    await show();
    await stars(4).click();
    await tag("Claims").click();
    await idea("Claim sorted fast").click();
    await stars(2).click();
    await expect.element(title()).toHaveValue("Claim sorted fast");
    await expect.element(idea("Claim took too long")).toHaveAttribute("aria-pressed", "false");
  });

  it("sends a chosen idea like any other title", async () => {
    await show();
    await stars(4).click();
    await idea("Really happy with Kerb").click();
    await userEvent.fill(body(), "Sent photos the same evening and had the payout in two weeks.");
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await send().click();
    expect(save.mock.calls[0]![1].input.title).toBe("Really happy with Kerb");
  });

  it("starts with no ideas on the edit page, where the saved title is theirs", async () => {
    await show(reviewPage(myReview()));
    await expect.element(title()).toHaveValue("Claim sorted fast");
    expect(ideas().elements()).toHaveLength(0);
    await userEvent.clear(title());
    await expect.element(ideas()).toBeVisible();
  });
});

describe("ReviewPage: editing", () => {
  it("opens filled in, with the status and Save changes, and sends an update", async () => {
    await show(reviewPage(myReview()));
    await expect.element(page.getByText("Waiting for checks")).toBeVisible();
    await expect.element(stars(4)).toBeChecked();
    await expect.element(title()).toHaveValue("Claim sorted fast");
    await expect
      .element(page.getByRole("button", { name: "Claims" }))
      .toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    expect(save.mock.calls[0]![0]).toBe("update");
  });

  it("warns that saving a published review sends it for checks again", async () => {
    await show(
      reviewPage(myReview({ status: "published", publishedAt: new Date("2026-10-06T09:00:00Z") })),
    );
    await expect.element(page.getByText("Published 6 Oct 2026")).toBeVisible();
    await expect.element(page.getByText("Saving sends it for checks again.")).toBeVisible();
  });

  it("shows why a review wasn't published", async () => {
    await show(
      reviewPage(myReview({ status: "rejected", moderationReason: "Contains personal details" })),
    );
    await expect.element(page.getByText("Not published")).toBeVisible();
    await expect.element(page.getByText("Contains personal details")).toBeVisible();
  });

  it("shows a title with HTML in it as text", async () => {
    await show(reviewPage(myReview({ title: "<b>hi</b>" })));
    await expect.element(title()).toHaveValue("<b>hi</b>");
    expect(document.querySelectorAll(".review b")).toHaveLength(0);
  });
});
