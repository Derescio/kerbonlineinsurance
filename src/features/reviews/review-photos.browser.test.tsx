import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import { ReviewPage, type PhotoDeps, type SaveReview } from "./ReviewPage";
import { myReview, reviewPage } from "./review-page.fixtures";

// A review's photos (6.7, decision 6; Figma 321:8360, 319:10686): staged on the page, sent only
// after the review saves, removals before uploads, and a failed photo retried on its own

vi.mock("#/features/auth/Turnstile", () => ({
  Turnstile: ({ onToken }: { onToken: (token: string | null) => void }) => (
    <button type="button" onClick={() => onToken("test-token")}>
      Pass robot check
    </button>
  ),
}));

const REVIEW_ID = "0193a000-0000-7000-8000-000000000001";
const jpeg = (name: string) => new File([new Uint8Array(8)], name, { type: "image/jpeg" });

let calls: string[];
let save: ReturnType<typeof vi.fn<SaveReview>>;
let deps: {
  upload: ReturnType<typeof vi.fn<PhotoDeps["upload"]>>;
  remove: ReturnType<typeof vi.fn<PhotoDeps["remove"]>>;
};

beforeEach(() => {
  sessionStorage.clear();
  calls = [];
  save = vi.fn<SaveReview>(async (kind) => {
    calls.push(kind);
    return { ok: true, data: { reviewId: REVIEW_ID } };
  });
  deps = {
    upload: vi.fn<PhotoDeps["upload"]>(async (file, reviewId) => {
      calls.push(`upload ${file.name} to ${reviewId}`);
      return { fileId: `f-${file.name}` };
    }),
    remove: vi.fn<PhotoDeps["remove"]>(async (fileId) => {
      calls.push(`remove ${fileId}`);
      return true;
    }),
  };
});

async function show(data = reviewPage()) {
  return renderWithRouter(
    <ReviewPage page={data} save={save} onStale={() => undefined} photoDeps={deps} />,
    `/account/policies/${data.policy.reference}/review`,
  );
}

const input = () =>
  page.getByLabelText("Choose photos", { exact: true }).element() as HTMLInputElement;

async function fillAndSend(button = "Send review") {
  await page.getByRole("radio", { name: "4 stars" }).click();
  await userEvent.fill(page.getByRole("textbox", { name: "Give it a title" }), "Claim sorted fast");
  await userEvent.fill(
    page.getByRole("textbox", { name: "Your review" }),
    "Sent photos the same evening and had the payout in two weeks.",
  );
  await page.getByRole("button", { name: "Pass robot check" }).click();
  await page.getByRole("button", { name: button }).click();
}

describe("review photos", () => {
  it("refuses a 4th photo with the limit's sentence", async () => {
    await show();
    await userEvent.upload(input(), [jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg"), jpeg("d.jpg")]);
    await expect.element(page.getByText("This review already has 3 photos.")).toBeVisible();
    expect(page.getByRole("img").elements()).toHaveLength(3);
    await expect.element(page.getByText("3 of 3 photos")).toBeVisible();
  });

  it("doesn't upload picked photos until the review is sent", async () => {
    await show();
    await userEvent.upload(input(), [jpeg("bumper.jpg")]);
    await expect.element(page.getByText("1 of 3 photos")).toBeVisible();
    expect(deps.upload).not.toHaveBeenCalled();
  });

  it("saves the review, then uploads each photo to it", async () => {
    await show();
    await userEvent.upload(input(), [jpeg("bumper.jpg"), jpeg("park.jpg")]);
    await fillAndSend();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "Thanks for your review" }))
      .toBeVisible();
    expect(calls).toEqual([
      "submit",
      `upload bumper.jpg to ${REVIEW_ID}`,
      `upload park.jpg to ${REVIEW_ID}`,
    ]);
  });

  it("removes a stored photo only after the update saved, and before new uploads", async () => {
    await show(reviewPage(myReview({ photos: [{ id: "f-old", thumbUrl: null }] })));
    await page.getByRole("button", { name: "Remove photo 1" }).click();
    expect(deps.remove).not.toHaveBeenCalled();
    await userEvent.upload(input(), [jpeg("new.jpg")]);
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "Thanks for your review" }))
      .toBeVisible();
    expect(calls).toEqual(["update", "remove f-old", `upload new.jpg to ${REVIEW_ID}`]);
  });

  it("keeps the review saved when a photo fails, and offers Try again on that photo alone", async () => {
    deps.upload.mockImplementationOnce(async (file, reviewId) => {
      calls.push(`upload ${file.name} to ${reviewId}`);
      return { fileId: `f-${file.name}` };
    });
    deps.upload.mockImplementationOnce(async () => {
      throw new Error("network");
    });
    await show();
    await userEvent.upload(input(), [jpeg("bumper.jpg"), jpeg("park.jpg")]);
    await fillAndSend();
    await expect
      .element(page.getByText("Your review is saved. 1 photo didn’t upload."))
      .toBeVisible();
    await expect.element(page.getByText("1 of 3 photos uploaded")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Save changes" })).toBeVisible();
    await expect.element(page.getByText("Waiting for checks")).toBeVisible();

    await page.getByRole("button", { name: "Try again" }).click();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "Thanks for your review" }))
      .toBeVisible();
    expect(deps.upload.mock.calls.map(([file]) => file.name)).toEqual([
      "bumper.jpg",
      "park.jpg",
      "park.jpg",
    ]);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("waits for every photo of a save before thanking you", async () => {
    // First save: the photo fails, so the review is saved with a failure
    deps.upload.mockImplementationOnce(async () => {
      throw new Error("network");
    });
    let finish: (value: { fileId: string }) => void = () => undefined;
    await show();
    await userEvent.upload(input(), [jpeg("bumper.jpg")]);
    await fillAndSend();
    await expect
      .element(page.getByText("Your review is saved. 1 photo didn’t upload."))
      .toBeVisible();

    // Second save with a new photo: the failed one goes up first, the new one is still uploading
    deps.upload.mockImplementationOnce(async () => ({ fileId: "f-bumper" }));
    deps.upload.mockImplementationOnce(
      () => new Promise<{ fileId: string }>((resolve) => (finish = resolve)),
    );
    await userEvent.upload(input(), [jpeg("park.jpg")]);
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect.poll(() => deps.upload.mock.calls.length).toBe(3);
    await new Promise((r) => setTimeout(r, 100));
    expect(
      page.getByRole("heading", { level: 1, name: "Thanks for your review" }).elements(),
    ).toHaveLength(0);

    finish({ fileId: "f-park" });
    await expect
      .element(page.getByRole("heading", { level: 1, name: "Thanks for your review" }))
      .toBeVisible();
  });

  it("doesn't thank you while a removal is still failing", async () => {
    deps.remove.mockResolvedValue(false);
    await show(reviewPage(myReview({ photos: [{ id: "f-old", thumbUrl: null }] })));
    await page.getByRole("button", { name: "Remove photo 1" }).click();
    await page.getByRole("button", { name: "Pass robot check" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect
      .element(page.getByText("Your review is saved. 1 photo didn’t upload."))
      .toBeVisible();
    await new Promise((r) => setTimeout(r, 100));
    expect(
      page.getByRole("heading", { level: 1, name: "Thanks for your review" }).elements(),
    ).toHaveLength(0);
  });
});
