import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import type { ReactNode } from "react";

import { productIds } from "#/features/quote/products";
import { renderWithRouter } from "#/test/router";

import { ClosingCta } from "./ClosingCta";
import { Hero } from "./Hero";
import { HowItWorks } from "./HowItWorks";
import { InsuranceTypes } from "./InsuranceTypes";
import { LandingPage } from "./LandingPage";
import { QuickActions } from "./QuickActions";
import { TrustStrip } from "./TrustStrip";
import { WhatCustomersSay } from "./WhatCustomersSay";
import {
  emptySummary,
  publicReview,
  summary,
  tomsReview,
} from "#/features/reviews/public/public-reviews.fixtures";

// The landing's quote buttons are router <Link>s (5.1), so each part renders in a router
const render = async (ui: ReactNode) => (await renderWithRouter(ui)).screen;

describe("TrustStrip", () => {
  it("the trust strip's rating tile reads 4.2 with stars and 128 reviews, the whole tile linking to /reviews", async () => {
    await render(<TrustStrip rating={{ average: 4.2, count: 128 }} />);
    const tile = page.getByRole("link", {
      name: "4.2 out of 5. 128 reviews from verified Kerb demo customers",
    });
    await expect.element(tile).toHaveAttribute("href", "/reviews");
    await expect
      .element(page.getByText("128 reviews from verified Kerb demo customers"))
      .toBeVisible();
    expect(getComputedStyle(tile.element()).textDecorationLine).toBe("none");
    await expect.element(page.getByText("Reviews coming soon")).not.toBeInTheDocument();
  });

  it("has three stats, with the rating slot waiting for real reviews", async () => {
    const { container } = await render(<TrustStrip />);
    const stats = [...container.querySelectorAll("li")].map((li) => li.textContent);
    expect(stats).toHaveLength(3);
    expect(stats[0]).toContain("Reviews coming soon");
  });

  it("shows no review score, review count, stars or regulator number", async () => {
    const { container } = await render(<TrustStrip />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/\d(\.\d)?\s*\/\s*5/); // 4.8 / 5
    expect(text).not.toMatch(/[\d,]+\s+(customer\s+)?reviews/i); // From 12,400 customer reviews
    expect(text).not.toMatch(/★|\bFCA\b|firm reference|FRN/i);
    expect(container.querySelector("svg")).toBeNull();
  });
});

describe("WhatCustomersSay", () => {
  const third = publicReview({
    id: "00000000-0000-4000-8000-000000000003",
    shownAs: "Priya S.",
    title: "Easy to buy, one hiccup",
  });

  it("features the highest rated quote on the green, the others beside it, words before who said them", async () => {
    await render(<WhatCustomersSay reviews={[tomsReview, publicReview(), third]} count={128} />);
    await expect.element(page.getByRole("heading", { name: "What customers say" })).toBeVisible();
    const quotes = page.getByRole("article").elements();
    expect(quotes).toHaveLength(3);
    // Jane's 5 stars beat Tom's 2, though Tom's is newer
    expect(quotes[0]!.className).toContain("says__quote--featured");
    expect(quotes[0]!.querySelector("h3")?.textContent).toBe("Claim sorted in a week");
    const jane = page.getByRole("article", { name: "Claim sorted in a week" });
    await expect.element(jane.getByText("Jane C.")).toBeVisible();
    await expect
      .element(jane.getByText("Car insurance · Verified Kerb demo customer"))
      .toBeVisible();
    await expect.element(jane.getByRole("img", { name: "5 out of 5 stars" })).toBeVisible();
    // The words first, then the stars and the name
    const text = quotes[0]!.textContent ?? "";
    expect(text.indexOf("My car was hit")).toBeLessThan(text.indexOf("Jane C."));
    const body = jane.getByText(/My car was hit/).element();
    expect(getComputedStyle(body).webkitLineClamp).toBe("5");
    expect(page.getByRole("link", { name: /Read more/ }).elements()).toHaveLength(0);
    await expect
      .element(page.getByRole("link", { name: "See all 128 reviews" }))
      .toHaveAttribute("href", "/reviews");
  });

  it("one review fills the row on its own", async () => {
    const { container } = await render(<WhatCustomersSay reviews={[publicReview()]} />);
    expect(container.querySelector(".says__grid--single")).not.toBeNull();
    await expect.element(page.getByRole("link", { name: "See all reviews" })).toBeVisible();
  });

  it("is absent with no reviews", async () => {
    const { container } = await render(<WhatCustomersSay reviews={[]} />);
    expect(container.textContent).toBe("");
  });
});

describe("InsuranceTypes", () => {
  it("lists the six types in Figma order, with car open", async () => {
    const { container } = await render(<InsuranceTypes />);
    const labels = [...container.querySelectorAll("summary")].map((s) => s.textContent);
    expect(labels).toEqual([
      "Car insurance",
      "Home insurance",
      "Condo insurance",
      "Tenant insurance",
      "Landlord insurance",
      "Pet insurance",
      "Business insurance",
    ]);
    const open = [...container.querySelectorAll("details[open] summary")].map((s) => s.textContent);
    expect(open).toEqual(["Car insurance"]);
    await expect
      .element(page.getByRole("link", { name: "Get a car insurance quote" }))
      .toHaveAttribute("href", "/quote?type=car");
  });

  it("opens another type on click, with a quote link for that type", async () => {
    await render(<InsuranceTypes />);
    const home = page.getByText("Home insurance");
    await home.click();
    const details = home.element().closest("details")!;
    expect(details.open).toBe(true);
    await expect
      .element(page.getByRole("link", { name: "Get a home insurance quote" }))
      .toHaveAttribute("href", "/quote?type=home");
  });

  it("keeps one type open at a time, across both columns", async () => {
    const { container } = await render(<InsuranceTypes />);
    const openLabels = () =>
      [...container.querySelectorAll("details[open] summary")].map((s) => s.textContent);
    await page.getByText("Home insurance").click();
    await expect.poll(openLabels).toEqual(["Home insurance"]);
    await page.getByText("Pet insurance").click();
    await expect.poll(openLabels).toEqual(["Pet insurance"]);
    // Closing the open one leaves none open
    await page.getByText("Pet insurance").click();
    await expect.poll(openLabels).toEqual([]);
  });

  it("gives every type one quote link with its own type", async () => {
    const { container } = await render(<InsuranceTypes />);
    const hrefs = [...container.querySelectorAll("details a")].map((a) => a.getAttribute("href"));
    // Columns read car, home, condo, then tenant, landlord, pet, business: the productIds order
    expect(hrefs).toEqual(productIds.map((id) => `/quote?type=${id}`));
  });
});

describe("HowItWorks", () => {
  it("has a heading, three ordered steps and a quote link", async () => {
    const { container } = await render(<HowItWorks />);
    await expect
      .element(page.getByRole("heading", { level: 2 }))
      .toHaveTextContent("From quote to covered in minutes");
    expect(container.querySelectorAll("ol > li")).toHaveLength(3);
    await expect
      .element(page.getByRole("link", { name: "Get a quote" }))
      .toHaveAttribute("href", "/quote");
  });

  it("lazy-loads a decorative photo with its size set", async () => {
    const { container } = await render(<HowItWorks />);
    const img = container.querySelector("picture img")!;
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("alt")).toBe("");
    expect(Number(img.getAttribute("width"))).toBeGreaterThan(0);
    expect(Number(img.getAttribute("height"))).toBeGreaterThan(0);
    expect(container.querySelector('picture source[type="image/avif"]')).not.toBeNull();
  });
});

describe("QuickActions", () => {
  it("links each tile and the account link to its page", async () => {
    await render(<QuickActions />);
    const expected: [RegExp, string][] = [
      [/^Make a claim/, "/account/claims/new"],
      [/^Track a claim/, "/claims/track"],
      [/^Get your documents/, "/account/documents"],
      [/^Make a payment/, "/account/payments"],
      [/^Go to your account$/, "/account"],
    ];
    for (const [name, href] of expected) {
      await expect.element(page.getByRole("link", { name })).toHaveAttribute("href", href);
    }
  });
});

describe("ClosingCta", () => {
  it("links to the quote and to a saved quote", async () => {
    await render(<ClosingCta />);
    await expect
      .element(page.getByRole("link", { name: "Get a quote" }))
      .toHaveAttribute("href", "/quote");
    await expect
      .element(page.getByRole("link", { name: "Continue a saved quote" }))
      .toHaveAttribute("href", "/quote/retrieve");
  });
});

describe("Hero photo", () => {
  it.each([1280, 1024, 768])("is as tall as the copy column at %i px", async (width) => {
    await page.viewport(width, 800);
    const { container } = await render(<Hero />);
    const photo = container.querySelector(".hero__photo")!.getBoundingClientRect();
    const copy = container.querySelector(".hero__copy")!.getBoundingClientRect();
    expect(photo.top).toBe(copy.top);
    expect(photo.height).toBe(copy.height);
  });
});

describe("LandingPage", () => {
  it("has one h1, then the section h2s in Figma order", async () => {
    const { container } = await render(<LandingPage />);
    const headings = [...container.querySelectorAll("h1, h2, h3, h4")].map(
      (h) => `${h.tagName} ${h.textContent}`,
    );
    expect(headings).toEqual([
      "H1 Insurance made simpler.",
      "H2 Let's get you covered.",
      "H2 Insurance for every situation",
      "H2 From quote to covered in minutes",
      "H2 Already with Kerb?",
      "H2 See your price in two minutes.",
    ]);
  });

  it("puts What customers say after the trust strip when there are reviews", async () => {
    const reviews = { summary: { ...summary }, latest: [publicReview()] };
    const { container } = await render(<LandingPage reviews={reviews} />);
    const h2s = [...container.querySelectorAll("h2")].map((h) => h.textContent);
    expect(h2s.slice(1, 3)).toEqual(["What customers say", "Insurance for every situation"]);
    await expect
      .element(page.getByRole("link", { name: /^4\.2 out of 5\. 128 reviews/ }))
      .toBeVisible();
  });

  it("with no published reviews, says Reviews coming soon and hides What customers say", async () => {
    await render(<LandingPage reviews={{ summary: emptySummary, latest: [] }} />);
    await expect.element(page.getByText("Reviews coming soon")).toBeVisible();
    await expect.element(page.getByText("What customers say")).not.toBeInTheDocument();
  });
});
