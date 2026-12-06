import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { renderWithRouter } from "#/test/router";

import {
  emptySummary,
  firstPage,
  publicReview,
  summary,
  tomsReview,
} from "./public-reviews.fixtures";
import { ReviewsPage, type ReviewsPageProps } from "./ReviewsPage";
import type { PublicReviewFilters } from "./types";

// /reviews (6.9; frames 356:14435 to 356:14481)

const loadMore = vi.fn<ReviewsPageProps["loadMore"]>();
const onFilter = vi.fn<ReviewsPageProps["onFilter"]>();

beforeEach(() => {
  vi.clearAllMocks();
});

async function show(over: Partial<ReviewsPageProps> = {}, filters: PublicReviewFilters = {}) {
  await page.viewport(1440, 900);
  return renderWithRouter(
    <ReviewsPage
      filters={filters}
      summary={summary}
      page={firstPage}
      loadMore={loadMore}
      onFilter={onFilter}
      {...over}
    />,
    "/reviews",
  );
}

describe("ReviewsPage", () => {
  it("summary shows 4.2, from 128 reviews and the honesty line", async () => {
    await show();
    await expect.element(page.getByText("4.2", { exact: true })).toBeVisible();
    await expect.element(page.getByText("from 128 reviews")).toBeVisible();
    await expect
      .element(
        page.getByText(
          "Every review here is from a verified Kerb demo customer. We publish low ratings too.",
        ),
      )
      .toBeVisible();
    await expect.element(page.getByText("Ratings spread · all reviews")).toBeVisible();
  });

  it("the spread has a link per star with its count, setting stars", async () => {
    await show({}, { product: "car" });
    await expect.element(page.getByText("Ratings spread · car reviews")).toBeVisible();
    const two = page.getByRole("link", { name: "2★ 8 reviews" });
    await expect.element(two).toHaveAttribute("href", "/reviews?product=car&stars=2");
    await two.click();
    expect(onFilter).toHaveBeenCalledWith({ product: "car", stars: 2 });
  });

  it("Mentioned most lists tags with counts as links, setting tag", async () => {
    await show();
    const claims = page.getByRole("link", { name: "Claims 34" });
    await expect.element(claims).toHaveAttribute("href", "/reviews?tag=claims");
    await claims.click();
    expect(onFilter).toHaveBeenCalledWith({ tag: "claims" });
  });

  it("the product tabs, stars and tag selects call onFilter, keeping the other filters", async () => {
    await show({}, { stars: 4 });
    await page.getByRole("link", { name: "Home", exact: true }).click();
    expect(onFilter).toHaveBeenLastCalledWith({ stars: 4, product: "home" });
    await page.getByRole("combobox", { name: "Tag" }).selectOptions("Price");
    expect(onFilter).toHaveBeenLastCalledWith({ stars: 4, tag: "price" });
    await page.getByRole("combobox", { name: "Stars" }).selectOptions("1 star");
    expect(onFilter).toHaveBeenLastCalledWith({ stars: 1 });
    await expect
      .element(page.getByRole("link", { name: "All", exact: true }))
      .toHaveAttribute("aria-current", "true");
  });

  it('a card shows Jane C., Verified Kerb demo customer, "Car insurance · 3 Dec 2026", stars, title, text, tags and thumbnails', async () => {
    await show();
    const card = page.getByRole("article", { name: "Claim sorted in a week" });
    await expect.element(card.getByText("Jane C.")).toBeVisible();
    await expect.element(card.getByText("Verified Kerb demo customer")).toBeVisible();
    await expect.element(card.getByText("Car insurance · 3 Dec 2026")).toBeVisible();
    await expect.element(card.getByRole("img", { name: "5 out of 5 stars" })).toBeVisible();
    await expect.element(card.getByText("Customer service")).toBeVisible();
    const thumbs = card.getByRole("button", { name: /Open photo/ });
    expect(thumbs.elements()).toHaveLength(2);
    expect(card.element().querySelector("img")?.getAttribute("src")).toBe(
      "/media/r/00000000-0000-4000-8000-0000000000a1/thumb",
    );
    await expect.element(page.getByRole("heading", { name: "All reviews" })).toBeVisible();
  });

  it('a title "<b>hi</b>" and a body with a line break render as text, the break kept', async () => {
    await show({
      page: {
        reviews: [
          publicReview({ title: "<b>hi</b>", body: "First line\nSecond <script>x</script> line" }),
        ],
        next: null,
      },
    });
    const card = page.getByRole("article", { name: "<b>hi</b>" });
    await expect.element(card).toBeVisible();
    expect(card.element().querySelector("b, script")).toBeNull();
    const body = card.getByText(/First line/).element() as HTMLElement;
    expect(body.textContent).toBe("First line\nSecond <script>x</script> line");
    expect(getComputedStyle(body).whiteSpace).toBe("pre-line");
  });

  it("a thumbnail opens the photo dialog with Photo 1 of 2, next is reachable, Escape closes and focus returns", async () => {
    await show();
    const opener = page.getByRole("button", { name: "Open photo 1 of 2 from Jane C.’s review" });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Jane C." });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByText("Photo 1 of 2")).toBeVisible();
    await expect
      .element(dialog.getByRole("img", { name: "Photo 1 of 2 from Jane C.’s review" }))
      .toHaveAttribute("src", "/media/r/00000000-0000-4000-8000-0000000000a1");
    await expect.element(dialog.getByRole("button", { name: "Close photo" })).toBeVisible();
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect.element(dialog.getByText("Photo 2 of 2")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(opener).toHaveFocus();
  });

  it("Show more reviews appends the next page and hides when next is null", async () => {
    loadMore.mockResolvedValue({
      reviews: [publicReview({ id: "00000000-0000-4000-8000-000000000003", title: "Third one" })],
      next: null,
    });
    await show();
    await page.getByRole("button", { name: "Show more reviews" }).click();
    await expect.element(page.getByRole("article", { name: "Third one" })).toBeVisible();
    expect(loadMore).toHaveBeenCalledWith(firstPage.next);
    expect(page.getByRole("article").elements()).toHaveLength(3);
    await expect
      .element(page.getByRole("button", { name: "Show more reviews" }))
      .not.toBeInTheDocument();
  });

  it('the next step reads "Get a car quote" with product car, "Get a quote" without, and links to the quote start', async () => {
    const { screen } = await show({}, { product: "car" });
    const car = page.getByRole("link", { name: "Get a car quote" });
    expect(car.elements()).toHaveLength(2);
    await expect.element(car.first()).toHaveAttribute("href", "/quote?type=car");
    await expect
      .element(page.getByRole("link", { name: "Retrieve a saved quote" }).first())
      .toHaveAttribute("href", "/quote/retrieve");
    await screen.unmount();
    await show();
    await expect
      .element(page.getByRole("link", { name: "Get a quote" }).first())
      .toHaveAttribute("href", "/quote");
  });

  it('no reviews at all shows "No reviews yet…" with Get a quote and no summary', async () => {
    await show({ summary: emptySummary, page: { reviews: [], next: null } });
    await expect
      .element(
        page.getByText("No reviews yet. Once customers share how Kerb went, they’ll show here."),
      )
      .toBeVisible();
    await expect.element(page.getByRole("link", { name: "Get a quote" })).toBeVisible();
    await expect.element(page.getByText(/from \d+ reviews/)).not.toBeInTheDocument();
    await expect.element(page.getByText("Mentioned most")).not.toBeInTheDocument();
  });

  it("a product with no reviews keeps the filters, with no summary and Show all reviews", async () => {
    await show({ summary: emptySummary, page: { reviews: [], next: null } }, { product: "home" });
    await expect.element(page.getByText("No reviews match these filters.")).toBeVisible();
    await expect.element(page.getByText(/^No reviews yet/)).not.toBeInTheDocument();
    await expect.element(page.getByRole("link", { name: "Car", exact: true })).toBeVisible();
    await expect.element(page.getByText(/^from \d+ review/)).not.toBeInTheDocument();
  });

  it("one review reads from 1 review", async () => {
    await show({ summary: { ...summary, count: 1, stars: { 5: 1, 4: 0, 3: 0, 2: 0, 1: 0 } } });
    await expect.element(page.getByText("from 1 review", { exact: true })).toBeVisible();
  });

  it('filters matching nothing show "No reviews match these filters." and Show all reviews', async () => {
    await show({ page: { reviews: [], next: null } }, { stars: 1, tag: "renewal" });
    await expect.element(page.getByText("No reviews match these filters.")).toBeVisible();
    await page.getByRole("link", { name: "Show all reviews" }).click();
    expect(onFilter).toHaveBeenCalledWith({});
  });

  it("Tom R.'s home review reads Home insurance with two stars", async () => {
    await show();
    const card = page.getByRole("article", { name: tomsReview.title });
    await expect.element(card.getByText("Home insurance · 2 Dec 2026")).toBeVisible();
    await expect.element(card.getByRole("img", { name: "2 out of 5 stars" })).toBeVisible();
  });
});
