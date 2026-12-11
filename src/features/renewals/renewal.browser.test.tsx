import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  changesFixture,
  homeDetail,
  policyDetail,
} from "#/features/account/policy-detail.fixtures";
import { PolicyList } from "#/features/account/Overview";
import { policy as listed } from "#/features/account/overview.fixtures";
import { PolicyDetailPage } from "#/features/account/PolicyDetailPage";
import type { PolicyDetail, PolicyRenewal } from "#/server/data/policies";
import { renderWithRouter } from "#/test/router";

// Review renewal on the policy page (6.3e; Figma 06 Dialog – Review renewal 183:4336, the card in
// 01 Policy overview 183:3507), against mocked server functions. Stripe's form is a stand-in.

const fns = vi.hoisted(() => ({
  saveMyRenewalFn: vi.fn(),
  payMyRenewalFn: vi.fn(),
  checkMyRenewalFn: vi.fn(),
}));
vi.mock("./server", () => fns);
vi.mock("#/features/quote/StripeCheckout", () => ({
  StripeCheckout: ({ clientSecret }: { clientSecret: string }) => (
    <p>Stripe form for {clientSecret}</p>
  ),
}));

const today = "2026-11-20";
const stat = (label: string) => page.getByRole("group", { name: label });
const dialog = () => page.getByRole("dialog");
const grid = () => page.getByRole("region", { name: "Make a change" });

const offered: PolicyRenewal = {
  stage: "offered",
  autoRenew: true,
  thisYear: { pence: 3_820, per: "mo" },
  next: { pence: 3_910, per: "mo", from: "2027-03-14" },
  reason: "Your price went up by 90p because repair costs have risen.",
  paymentDay: "2027-03-11",
  annualMileage: 6_000,
  endsOn: "2027-03-13",
};
const early: PolicyRenewal = {
  stage: "early",
  offerFrom: "2027-02-12",
  autoRenew: true,
  endsOn: "2027-03-13",
};

const withRenewal = (renewal: PolicyRenewal, over: Partial<PolicyDetail> = {}) =>
  policyDetail({ changes: changesFixture({ eligible: true }), renewal, ...over });

const show = (detail: PolicyDetail) =>
  renderWithRouter(<PolicyDetailPage policy={detail} today={today} />, "/account/policies/x");

const openReview = () => userEvent.click(grid().getByRole("button", { name: /Review renewal/ }));

beforeEach(() => {
  for (const fn of Object.values(fns)) fn.mockReset();
  fns.saveMyRenewalFn.mockResolvedValue({ ok: true, data: { status: "saved" } });
});

describe("the Review renewal card", () => {
  it("sits just before Cancel policy on a car and on a home", async () => {
    for (const detail of [
      withRenewal(early),
      homeDetail({ changes: changesFixture({ eligible: true }), renewal: early }),
    ]) {
      await show(detail);
      const names = grid()
        .getByRole("button")
        .all()
        .map((b) => b.element().textContent ?? "");
      const review = names.findIndex((n) => n.includes("Review renewal"));
      expect(review).toBeGreaterThan(-1);
      expect(names[review + 1]).toContain("Cancel policy");
    }
  });

  it("isn't there with no renewal to show (a scheduled cancellation, say)", async () => {
    await show(withRenewal(null));
    await expect.element(page.getByText(/Review renewal/)).not.toBeInTheDocument();
  });
});

describe("the dialog, priced (frame 183:4336)", () => {
  it("compares this year with next, gives the reason, and offers mileage and the choice", async () => {
    await show(withRenewal(offered));
    await openReview();
    await expect.element(dialog().getByRole("heading", { name: "Review renewal" })).toBeVisible();
    await expect.element(dialog().getByText("This year")).toBeVisible();
    await expect.element(dialog().getByText("£38.20/mo")).toBeVisible();
    await expect.element(dialog().getByText("From 14 Mar 2027")).toBeVisible();
    await expect.element(dialog().getByText("£39.10/mo")).toBeVisible();
    await expect.element(dialog().getByText(offered.reason)).toBeVisible();
    await expect
      .element(dialog().getByRole("textbox", { name: "Estimated miles next year" }))
      .toHaveValue("6000");
    await expect
      .element(dialog().getByRole("radio", { name: "Renew automatically" }))
      .toBeChecked();
    await expect.element(dialog().getByText("We’ll take £39.10 on 11 Mar 2027")).toBeVisible();
    await expect.element(dialog().getByText("Your cover ends on 13 Mar 2027")).toBeVisible();
  });

  it("saves the mileage and the choice, then says so", async () => {
    await show(withRenewal(offered));
    await openReview();
    await userEvent.fill(
      dialog().getByRole("textbox", { name: "Estimated miles next year" }),
      "4000",
    );
    await userEvent.click(dialog().getByRole("button", { name: "Save" }));
    await expect.element(page.getByText("Your renewal is saved.")).toBeVisible();
    expect(fns.saveMyRenewalFn).toHaveBeenCalledWith({
      data: { input: { reference: "KRB-818784", autoRenew: true, annualMileage: 4_000 } },
    });
  });

  it("choosing Don't renew says when the cover ends", async () => {
    await show(withRenewal(offered));
    await openReview();
    // The label takes the click, as a person's would
    await userEvent.click(dialog().getByText("Don’t renew"));
    await expect.element(dialog().getByRole("radio", { name: "Don’t renew" })).toBeChecked();
    await userEvent.click(dialog().getByRole("button", { name: "Save" }));
    await expect
      .element(page.getByText("You won’t be renewed. Your cover ends on 13 Mar 2027."))
      .toBeVisible();
    expect(fns.saveMyRenewalFn).toHaveBeenCalledWith({
      data: { input: { reference: "KRB-818784", autoRenew: false, annualMileage: 6_000 } },
    });
  });

  it("shows a refusal from the server in the dialog", async () => {
    fns.saveMyRenewalFn.mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION", message: "We’re taking your renewal payment now.", fields: {} },
    });
    await show(withRenewal(offered));
    await openReview();
    await userEvent.click(dialog().getByRole("button", { name: "Save" }));
    await expect
      .element(dialog().getByText("We’re taking your renewal payment now."))
      .toBeVisible();
  });
});

describe("the dialog, before next year is priced", () => {
  it("says when the price comes, with the choice and no mileage", async () => {
    await show(withRenewal(early));
    await openReview();
    await expect
      .element(dialog().getByText("We’ll send next year’s price on 12 Feb 2027."))
      .toBeVisible();
    await expect.element(dialog().getByText("We’ll email you 30 days before")).toBeVisible();
    await expect
      .element(dialog().getByRole("textbox", { name: "Estimated miles next year" }))
      .not.toBeInTheDocument();
  });

  it("a home's priced dialog has no mileage", async () => {
    await show(
      homeDetail({
        changes: changesFixture({ eligible: true }),
        renewal: { ...offered, annualMileage: null },
      }),
    );
    await openReview();
    await expect.element(dialog().getByText("£39.10/mo")).toBeVisible();
    await expect
      .element(dialog().getByRole("textbox", { name: "Estimated miles next year" }))
      .not.toBeInTheDocument();
  });
});

describe("the policies list, a renewed home (Damion chose B, 30 Nov 2026)", () => {
  const thisYear = listed({
    id: "home",
    reference: "KRB-498281",
    product: "home",
    startsOn: "2026-12-01",
    endsOn: "2027-11-30",
    label: { kind: "home", line1: "12 main street", town: "Boston" },
    renewedStartsOn: "2027-12-01",
  });
  const nextYear = listed({
    id: "next",
    reference: "KRB-677220",
    product: "home",
    startsOn: "2027-12-01",
    endsOn: "2028-11-30",
    label: { kind: "home", line1: "12 main street", town: "Boston" },
    renewalOfPolicyId: "home",
    annualTotalPence: 56_175,
  });

  for (const grouped of [true, false]) {
    it(`groups both years under the home, each linking to its page (${grouped ? "Policies" : "Overview"})`, async () => {
      await renderWithRouter(
        <PolicyList policies={[nextYear, thisYear]} today={today} grouped={grouped} />,
        "/account",
      );
      const home = page.getByRole("group", { name: "12 main street, Boston" });
      await expect.element(home).toBeVisible();
      await expect
        .element(
          home.getByRole("link", { name: /This year.*KRB-498281.*1 Dec 2026 – 30 Nov 2027/ }),
        )
        .toHaveAttribute("href", "/account/policies/KRB-498281");
      await expect
        .element(
          home.getByRole("link", { name: /Next year.*KRB-677220.*from 1 Dec 2027.*£561\.75/ }),
        )
        .toHaveAttribute("href", "/account/policies/KRB-677220");
      expect(page.getByText("12 main street, Boston").all()).toHaveLength(1);
    });
  }
});

describe("the Overview's ungrouped list, beside a renewed home", () => {
  it("still keeps a bundle's two policies together, car first (Damion's check)", async () => {
    const bundle = { id: "b1", savingPence: 9_600, ownSavingPence: 4_800 };
    const home = listed({
      id: "bh",
      reference: "KRB-152544",
      product: "home",
      bundle,
      label: { kind: "home", line1: "1471 Harmony Road N", town: "Oshawa" },
    });
    const car = listed({ id: "bc", reference: "KRB-840887", bundle });
    const other = listed({
      id: "o",
      reference: "KRB-657179",
      label: { kind: "car", plate: "FD69 KQB", make: "Ford", model: "Fiesta" },
    });
    await renderWithRouter(
      <PolicyList policies={[home, other, car]} today={today} grouped={false} />,
      "/account",
    );
    const hrefs = page
      .getByRole("link")
      .all()
      .map((l) => l.element().getAttribute("href"));
    expect(hrefs).toEqual([
      "/account/policies/KRB-840887",
      "/account/policies/KRB-152544",
      "/account/policies/KRB-657179",
    ]);
  });
});

describe("the dates card and links", () => {
  it("says Renewed with next year's start once it's bought", async () => {
    await show(withRenewal({ stage: "renewed", startsOn: "2027-03-14", reference: "KRB-654321" }));
    await expect.element(stat("Renewed").getByText("Starts 14 Mar 2027")).toBeVisible();
  });

  it("offers Pay to renew when the card couldn't be charged", async () => {
    fns.payMyRenewalFn.mockResolvedValue({ ok: true, data: { clientSecret: "cs_secret" } });
    await show(withRenewal({ stage: "needs_payment", endsOn: "2027-03-13" }));
    await expect.element(stat("Ends").getByText("13 Mar 2027")).toBeVisible();
    await expect
      .element(stat("Ends").getByText("We couldn’t take your renewal payment."))
      .toBeVisible();
    await userEvent.click(stat("Ends").getByRole("button", { name: "Pay to renew" }));
    expect(fns.payMyRenewalFn).toHaveBeenCalledWith({
      data: { input: { reference: "KRB-818784" } },
    });
    await expect.element(dialog().getByText("Stripe form for cs_secret")).toBeVisible();
  });

  it("links this year's page to next year's", async () => {
    await show(withRenewal({ stage: "renewed", startsOn: "2027-03-14", reference: "KRB-654321" }));
    await expect
      .element(stat("Renewed").getByRole("link", { name: "See next year’s policy" }))
      .toHaveAttribute("href", "/account/policies/KRB-654321");
  });

  it("links next year's page back to this year's, in its dates card", async () => {
    await show(
      policyDetail({
        startsOn: "2027-03-14",
        endsOn: "2028-03-13",
        renewalOf: { reference: "KRB-111111" },
      }),
    );
    await expect.element(stat("Starts").getByText("Follows KRB-111111")).toBeVisible();
    await expect
      .element(stat("Starts").getByRole("link", { name: "This year’s policy" }))
      .toHaveAttribute("href", "/account/policies/KRB-111111");
    await expect.element(page.getByText("Renewal of KRB-111111")).not.toBeInTheDocument();
  });

  it("labels an ended policy's schedule as expired", async () => {
    await show(policyDetail({ endsOn: "2026-03-13", startsOn: "2025-03-14" }));
    await expect.element(page.getByText("PDF · Expired 13 Mar 2026")).toBeVisible();
  });
});
