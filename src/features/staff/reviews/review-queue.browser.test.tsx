import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { useState } from "react";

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
    const waiting = tabs.getByRole("link", { name: "Waiting 12" });
    await expect.element(waiting).toHaveAttribute("aria-current", "page");
    await expect.element(waiting).toHaveAttribute("href", "/admin/reviews?status=pending");
    await expect
      .element(tabs.getByRole("link", { name: "Published 48" }))
      .toHaveAttribute("href", "/admin/reviews?status=published");
    await expect
      .element(tabs.getByRole("link", { name: "Rejected 3" }))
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

/** The route around the queue: onChanged re-reads the first page, as router.invalidate() does */
function Refreshing({
  read,
}: {
  read: () => { reviews: ModerationReview[]; next: null | { at: string; id: string } };
}) {
  const [first, setFirst] = useState(read);
  return (
    <ReviewQueue
      status="pending"
      counts={counts}
      first={first}
      actions={actions}
      onChanged={() => setFirst(read())}
    />
  );
}

describe("after a refresh", () => {
  it("a changed card gets its buttons back once reloaded", async () => {
    actions.approve.mockResolvedValueOnce({ ok: false, error: { message: REVIEW_CHANGED } });
    await page.viewport(1440, 900);
    await renderWithRouter(
      <Refreshing
        read={() => ({ reviews: [moderationReview(), { ...tomsReview }], next: null })}
      />,
      "/admin/reviews",
    );
    const jane = card("Claim sorted fast");
    await jane.getByRole("button", { name: "Approve" }).click();
    await jane.getByRole("button", { name: "Reload" }).click();
    await expect.element(jane.getByText(/changed while you were looking/)).not.toBeInTheDocument();
    await expect.element(jane.getByRole("button", { name: "Approve" })).toBeVisible();
  });

  it("keeps the pages loaded with Show more after a decision", async () => {
    const third = moderationReview({ id: "019a0000-0000-7000-8000-000000000003", title: "Third" });
    actions.loadMore.mockResolvedValue({ reviews: [third], next: null });
    let decided = false;
    await page.viewport(1440, 900);
    await renderWithRouter(
      <Refreshing
        read={() => ({
          reviews: decided ? [{ ...tomsReview }] : [moderationReview(), { ...tomsReview }],
          next: { at: "2026-12-02T08:12:00.000Z", id: tomsReview.id },
        })}
      />,
      "/admin/reviews",
    );
    await page.getByRole("button", { name: "Show more" }).click();
    await expect.element(card("Third")).toBeVisible();
    decided = true;
    await card("Claim sorted fast").getByRole("button", { name: "Approve" }).click();
    await expect.element(card("Claim sorted fast")).not.toBeInTheDocument();
    await expect.element(card("Third")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("moves focus to the next card's heading when a card leaves", async () => {
    await show();
    await card("Claim sorted fast").getByRole("button", { name: "Approve" }).click();
    await expect.element(card("Claim sorted fast")).not.toBeInTheDocument();
    await expect.element(page.getByRole("heading", { name: "Renewal price jumped" })).toHaveFocus();
  });

  it("shows a failed reject inside the dialog", async () => {
    actions.reject.mockResolvedValue({ ok: false, error: { message: "Check the fields." } });
    await show();
    await card("Claim sorted fast").getByRole("button", { name: "Reject" }).click();
    const dialog = page.getByRole("dialog", { name: "Reject this review?" });
    await dialog.getByText("Offensive language").click();
    await dialog.getByRole("button", { name: "Reject review" }).click();
    await expect.element(dialog.getByText("Check the fields.")).toBeVisible();
  });
});

describe("Reload on a card from Show more (final review I2)", () => {
  it("re-reads the loaded pages, so the card gets its buttons back", async () => {
    const third = () =>
      moderationReview({ id: "019a0000-0000-7000-8000-000000000003", title: "Third" });
    actions.loadMore.mockImplementation(async () => ({ reviews: [third()], next: null }));
    actions.approve.mockResolvedValueOnce({ ok: false, error: { message: REVIEW_CHANGED } });
    await page.viewport(1440, 900);
    await renderWithRouter(
      <Refreshing
        read={() => ({
          reviews: [moderationReview(), { ...tomsReview }],
          next: { at: "2026-12-02T08:12:00.000Z", id: tomsReview.id },
        })}
      />,
      "/admin/reviews",
    );
    await page.getByRole("button", { name: "Show more" }).click();
    const card3 = card("Third");
    await card3.getByRole("button", { name: "Approve" }).click();
    await card3.getByRole("button", { name: "Reload" }).click();
    await expect.element(card3.getByRole("button", { name: "Approve" })).toBeVisible();
    expect(actions.loadMore).toHaveBeenCalledTimes(2);
    expect(actions.loadMore.mock.calls[1]).toEqual(actions.loadMore.mock.calls[0]);
  });
});

describe("found on the preview (Damion, 3 Dec 2026)", () => {
  it("names a business policy's product", async () => {
    await show([
      moderationReview({ product: "business", reference: "KRB-900877", shownAs: "Jack T." }),
    ]);
    await expect
      .element(card("Claim sorted fast").getByText("Jack T. · Business insurance · KRB-900877"))
      .toBeVisible();
  });

  it("draws the stars in gold, with the empty ones outlined", async () => {
    await show([moderationReview({ rating: 3 })]);
    const stars = card("Claim sorted fast").getByRole("img", { name: "3 out of 5 stars" });
    const [on, off] = [
      stars.element().querySelector(".review-stars__star--on")!,
      stars.element().querySelector(".review-stars__star:not(.review-stars__star--on)")!,
    ];
    expect(getComputedStyle(on).fill).toBe("rgb(212, 175, 55)");
    expect(getComputedStyle(off).stroke).not.toBe("none");
  });
});
