import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { REVIEW_CHANGED, type ModerationReview, type QueueActions } from "../types";
import { NoReviewAccess } from "./NoReviewAccess";
import { counts, moderationReview, tomsReview } from "./review-queue.fixtures";
import { ReviewQueue } from "./ReviewQueue";

// The review queue (6.8, decisions 3–5; frames 338:11040 to 338:14243)

const actions = {
  approve: vi.fn<QueueActions["approve"]>(),
  reject: vi.fn<QueueActions["reject"]>(),
  loadMore: vi.fn<QueueActions["loadMore"]>(),
  photoUrl: vi.fn<QueueActions["photoUrl"]>(),
};
const onChanged = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  actions.approve.mockResolvedValue({ ok: true, data: { reviewId: "x", status: "published" } });
  actions.reject.mockResolvedValue({ ok: true, data: { reviewId: "x", status: "rejected" } });
  actions.photoUrl.mockImplementation(async (id) => ({ url: `/full-${id}.webp` }));
});

async function show(
  reviews: ModerationReview[] = [moderationReview(), tomsReview],
  status: "pending" | "published" | "rejected" = "pending",
  next: { at: string; id: string } | null = null,
) {
  await page.viewport(1440, 900);
  return renderWithRouter(
    <ReviewQueue
      status={status}
      counts={counts}
      first={{ reviews, next }}
      actions={actions}
      onChanged={onChanged}
    />,
    "/admin/reviews",
  );
}

const card = (title: string) => page.getByRole("article", { name: title });

describe("tabs", () => {
  it("are links with counts, the current one marked", async () => {
    await show();
    const tabs = page.getByRole("navigation", { name: "Review status" });
    const waiting = tabs.getByRole("link", { name: "Waiting, 12" });
    await expect.element(waiting).toHaveAttribute("aria-current", "page");
    await expect.element(waiting).toHaveAttribute("href", "/admin/reviews?status=pending");
    await expect
      .element(tabs.getByRole("link", { name: "Published, 48" }))
      .toHaveAttribute("href", "/admin/reviews?status=published");
    await expect
      .element(tabs.getByRole("link", { name: "Rejected, 3" }))
      .not.toHaveAttribute("aria-current");
  });
});

describe("a card", () => {
  it("shows the stars, word, tags, title, text, policy line and sent time", async () => {
    await show();
    const jane = card("Claim sorted fast");
    await expect.element(jane.getByRole("img", { name: "4 out of 5 stars" })).toBeVisible();
    await expect.element(jane.getByText("Very good")).toBeVisible();
    await expect.element(jane.getByText("Price", { exact: true })).toBeVisible();
    await expect.element(jane.getByText("Claims", { exact: true })).toBeVisible();
    await expect.element(jane.getByText(/the same evening/)).toBeVisible();
    await expect.element(jane.getByText("Jane C. · Car insurance · KRB-482913")).toBeVisible();
    await expect.element(jane.getByText("Sent 2 Dec 2026, 14:05", { exact: true })).toBeVisible();
    await expect.element(jane.getByText("Waiting for checks")).toBeVisible();
  });

  it("adds the edited time on a Waiting card only when it was edited", async () => {
    await show();
    await expect
      .element(
        card("Renewal price jumped").getByText("Sent 1 Dec 2026, 09:40 · Edited 2 Dec 2026, 08:12"),
      )
      .toBeVisible();
    await expect.element(card("Claim sorted fast").getByText(/Edited/)).not.toBeInTheDocument();
  });

  it("shows a title with markup as text", async () => {
    await show([moderationReview({ title: "<script>alert(1)</script>" })]);
    await expect
      .element(page.getByRole("heading", { name: "<script>alert(1)</script>" }))
      .toBeVisible();
  });

  it("on Published has Take down and the published date, and never Edited", async () => {
    await show(
      [
        moderationReview({
          status: "published",
          publishedAt: new Date("2026-12-02T15:00:00Z"),
          updatedAt: new Date("2026-12-02T15:00:00Z"),
        }),
      ],
      "published",
    );
    const jane = card("Claim sorted fast");
    await expect.element(jane.getByText("Published 2 Dec 2026", { exact: true })).toBeVisible();
    await expect.element(jane.getByRole("button", { name: "Take down" })).toBeVisible();
    await expect.element(jane.getByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    await expect.element(jane.getByText(/Edited/)).not.toBeInTheDocument();
  });

  it("on Rejected has the reason, the rejected date and Approve", async () => {
    await show(
      [
        moderationReview({
          status: "rejected",
          reason: "personal_details",
          moderatedAt: new Date("2026-12-02T16:00:00Z"),
          updatedAt: new Date("2026-12-02T16:00:00Z"),
        }),
      ],
      "rejected",
    );
    const jane = card("Claim sorted fast");
    await expect.element(jane.getByText("Contains personal details")).toBeVisible();
    await expect.element(jane.getByText("Rejected 2 Dec 2026", { exact: true })).toBeVisible();
    await expect.element(jane.getByText("Not published")).toBeVisible();
    await expect.element(jane.getByRole("button", { name: "Approve" })).toBeVisible();
    await expect.element(jane.getByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  });
});

describe("Approve", () => {
  it("sends the review as seen, removes the card, toasts and refreshes", async () => {
    await show();
    await card("Claim sorted fast").getByRole("button", { name: "Approve" }).click();
    expect(actions.approve).toHaveBeenCalledOnce();
    const [input, key] = actions.approve.mock.calls[0]!;
    expect(input).toEqual({
      reviewId: "019a0000-0000-7000-8000-000000000001",
      seenUpdatedAt: "2026-12-02T14:05:00.000Z",
      seenPhotoIds: [
        "019a0000-0000-7000-8000-0000000000p1",
        "019a0000-0000-7000-8000-0000000000p2",
      ],
    });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    await expect.element(card("Claim sorted fast")).not.toBeInTheDocument();
    await expect.element(page.getByText("Review published")).toBeVisible();
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows the changed alert with Reload when the review changed", async () => {
    actions.approve.mockResolvedValue({ ok: false, error: { message: REVIEW_CHANGED } });
    await show();
    const jane = card("Claim sorted fast");
    await jane.getByRole("button", { name: "Approve" }).click();
    await expect.element(jane.getByText(/changed while you were looking/)).toBeVisible();
    await jane.getByRole("button", { name: "Reload" }).click();
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("keeps the key after a failure, so a retry sends the same one", async () => {
    actions.approve.mockRejectedValueOnce(new Error("offline"));
    await show();
    const jane = card("Claim sorted fast");
    await jane.getByRole("button", { name: "Approve" }).click();
    await expect.element(jane.getByText("Something went wrong. Please try again.")).toBeVisible();
    await jane.getByRole("button", { name: "Approve" }).click();
    expect(actions.approve).toHaveBeenCalledTimes(2);
    expect(actions.approve.mock.calls[1]![1]).toBe(actions.approve.mock.calls[0]![1]);
  });
});

describe("Reject and Take down", () => {
  it("needs a reason, then sends from pending with the code", async () => {
    await show();
    const reject = card("Claim sorted fast").getByRole("button", { name: "Reject" });
    await reject.click();
    const dialog = page.getByRole("dialog", { name: "Reject this review?" });
    await expect.element(dialog).toBeVisible();
    await expect
      .element(
        dialog.getByText(
          "The customer sees the reason and can edit their review and send it again.",
        ),
      )
      .toBeVisible();
    expect(dialog.getByRole("radio").elements()).toHaveLength(5);
    await dialog.getByRole("button", { name: "Reject review" }).click();
    await expect.element(dialog.getByText("Choose a reason.")).toBeVisible();
    expect(actions.reject).not.toHaveBeenCalled();
    await dialog.getByText("Advertising or spam").click();
    await dialog.getByRole("button", { name: "Reject review" }).click();
    expect(actions.reject.mock.calls[0]![0]).toMatchObject({
      from: "pending",
      reason: "advertising",
    });
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(card("Claim sorted fast")).not.toBeInTheDocument();
  });

  it("closes on Escape with focus back on Reject", async () => {
    await show();
    const reject = card("Claim sorted fast").getByRole("button", { name: "Reject" });
    await reject.click();
    await expect.element(page.getByRole("dialog", { name: "Reject this review?" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("dialog", { name: "Reject this review?" }))
      .not.toBeInTheDocument();
    await expect.element(reject).toHaveFocus();
  });

  it("takes down a published review from published", async () => {
    await show([moderationReview({ status: "published", publishedAt: new Date() })], "published");
    await card("Claim sorted fast").getByRole("button", { name: "Take down" }).click();
    const dialog = page.getByRole("dialog", { name: "Take down this review?" });
    await expect
      .element(dialog.getByText("It comes off our site. The customer sees the reason."))
      .toBeVisible();
    await dialog.getByText("Contains personal details").click();
    await dialog.getByRole("button", { name: "Take down review" }).click();
    expect(actions.reject.mock.calls[0]![0]).toMatchObject({
      from: "published",
      reason: "personal_details",
    });
  });
});

describe("Show more", () => {
  it("appends the next page and goes when there's no more", async () => {
    actions.loadMore.mockResolvedValue({
      reviews: [moderationReview({ id: "019a0000-0000-7000-8000-000000000003", title: "Third" })],
      next: null,
    });
    await show(undefined, "pending", { at: "2026-12-02T08:12:00.000Z", id: tomsReview.id });
    await page.getByRole("button", { name: "Show more" }).click();
    expect(actions.loadMore).toHaveBeenCalledWith("pending", {
      at: "2026-12-02T08:12:00.000Z",
      id: tomsReview.id,
    });
    await expect.element(card("Third")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });
});

describe("photos", () => {
  it("open in a dialog, one at a time, with Previous, Next and Close", async () => {
    await show();
    await card("Claim sorted fast").getByRole("button", { name: "Open photo 1 of 2" }).click();
    const dialog = page.getByRole("dialog", { name: "Photo 1 of 2" });
    await expect.element(dialog).toBeVisible();
    await expect
      .element(dialog.getByRole("img"))
      .toHaveAttribute("src", "/full-019a0000-0000-7000-8000-0000000000p1.webp");
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect.element(page.getByRole("dialog", { name: "Photo 2 of 2" })).toBeVisible();
    await page
      .getByRole("dialog", { name: "Photo 2 of 2" })
      .getByRole("button", { name: "Previous" })
      .click();
    await expect.element(page.getByRole("dialog", { name: "Photo 1 of 2" })).toBeVisible();
    await page
      .getByRole("dialog", { name: "Photo 1 of 2" })
      .getByRole("button", { name: "Close" })
      .click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("empty states and no access", () => {
  it.each([
    ["pending", "No reviews waiting. New ones appear here as customers send them."],
    ["published", "No published reviews yet."],
    ["rejected", "No rejected reviews."],
  ] as const)("%s says so", async (status, sentence) => {
    await show([], status);
    await expect.element(page.getByText(sentence)).toBeVisible();
  });

  it("tells a claims handler they don't have access", async () => {
    await renderWithRouter(<NoReviewAccess />, "/admin/reviews");
    await expect.element(page.getByRole("heading", { name: "Reviews" })).toBeVisible();
    await expect.element(page.getByText("You don’t have access to reviews.")).toBeVisible();
  });
});
