import { describe, expect, it } from "vite-plus/test";

import { TOOL_RESULT_TOKENS_MAX } from "../config";
import { claimsDto, documentsDto, policiesDto, reviewsDto, trimQuote } from "./dto";
import {
  CAR_POLICY,
  CLAIMS,
  FIXTURE_TODAY,
  HOME_POLICY,
  NEXT_PAYMENT,
  OLD_POLICY,
  QUOTES,
  REVIEW_SUMMARY,
  fixturePolicy,
  listItem,
} from "./fixtures";

// What each tool tells the model and what it shows the panel (7.4, decisions 3, 4, 5, 22, 23 and
// 26). The key snapshots are the allowlists: adding a field fails here until it's added on purpose.

/** Every key path, arrays collapsed to [], sorted and unique */
function keyPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return [...new Set(value.flatMap((v) => keyPaths(v, `${prefix}[]`)))];
  if (value && typeof value === "object") {
    return [
      ...new Set(
        Object.entries(value).flatMap(([k, v]) => {
          const path = prefix ? `${prefix}.${k}` : k;
          return [path, ...keyPaths(v, path)];
        }),
      ),
    ].sort();
  }
  return [];
}

const policies = () =>
  policiesDto({
    policies: [CAR_POLICY, HOME_POLICY, OLD_POLICY],
    nextPayment: NEXT_PAYMENT,
    today: FIXTURE_TODAY,
  });

describe("getMyPolicies DTOs", () => {
  it("model DTO keys match the allowlist", () => {
    expect(keyPaths(policies().model)).toMatchInlineSnapshot(`
      [
        "nextPayment",
        "nextPayment.dueOn",
        "nextPayment.kind",
        "nextPayment.pence",
        "policies",
        "policies[].addons",
        "policies[].autoRenew",
        "policies[].compulsoryExcessPence",
        "policies[].coverLevel",
        "policies[].drivers",
        "policies[].drivers[].firstName",
        "policies[].drivers[].lastName",
        "policies[].drivers[].main",
        "policies[].endsOn",
        "policies[].insures",
        "policies[].insures.line1",
        "policies[].insures.make",
        "policies[].insures.model",
        "policies[].insures.plate",
        "policies[].insures.town",
        "policies[].plan",
        "policies[].plan.instalmentPence",
        "policies[].plan.kind",
        "policies[].plan.yearPence",
        "policies[].product",
        "policies[].reference",
        "policies[].renewal",
        "policies[].renewal.from",
        "policies[].renewal.offerFrom",
        "policies[].renewal.per",
        "policies[].renewal.pricePence",
        "policies[].renewal.stage",
        "policies[].renewsOn",
        "policies[].startsOn",
        "policies[].status",
        "policies[].voluntaryExcessPence",
      ]
    `);
  });

  it("display DTO keys match the allowlist", () => {
    expect(keyPaths(policies().display)).toMatchInlineSnapshot(`
      [
        "chips",
        "chips[].href",
        "chips[].label",
        "chips[].ref",
        "kind",
      ]
    `);
  });

  it("states the facts the answers need", () => {
    const [car, home] = policies().model.policies;
    expect(car).toMatchObject({
      reference: "KRB-482913",
      product: "car",
      insures: { make: "Volkswagen", model: "Golf", plate: "LK19 XZT" },
      endsOn: "2027-03-14",
      compulsoryExcessPence: 25_000,
      voluntaryExcessPence: 10_000,
      addons: ["breakdown"],
      drivers: [
        { firstName: "Jane", lastName: "Carter", main: true },
        { firstName: "Alex", lastName: "Carter", main: false },
      ],
      plan: { kind: "monthly", instalmentPence: 4_771 },
    });
    expect(home).toMatchObject({ insures: { line1: "12 Elm Road", town: "Reading" } });
  });

  it("leaves out a policy cancelled 13 months ago, and keeps at most 5", () => {
    expect(policies().model.policies.map((p) => p.reference)).toEqual(["KRB-482913", "KRB-731044"]);
    const many = Array.from({ length: 7 }, (_, i) =>
      fixturePolicy({ ...CAR_POLICY, reference: `KRB-90000${i}`, startsOn: `2026-0${i + 1}-01` }),
    );
    const kept = policiesDto({ policies: many, nextPayment: NEXT_PAYMENT, today: FIXTURE_TODAY });
    // The 5 that started most recently, in the account's own order
    expect(kept.model.policies.map((p) => p.reference)).toEqual([
      "KRB-900002",
      "KRB-900003",
      "KRB-900004",
      "KRB-900005",
      "KRB-900006",
    ]);
  });

  it("states the day each live policy renews, so Kerbie never works it out (7.4 eval, K616)", () => {
    const [car, home] = policies().model.policies;
    expect(car!.renewsOn).toBe("2027-03-15");
    expect(home!.renewsOn).toBe("2027-09-02");
    const cancelled = policiesDto({
      policies: [fixturePolicy({ ...CAR_POLICY, status: "cancelled", cancelledOn: "2027-02-01" })],
      nextPayment: NEXT_PAYMENT,
      today: FIXTURE_TODAY,
    });
    expect(cancelled.model.policies[0]!.renewsOn).toBeNull();
  });

  it("gives the renewal price only once it's offered", () => {
    const [car, home] = policies().model.policies;
    expect(car!.renewal).toEqual({
      stage: "offered",
      from: "2027-03-15",
      pricePence: 4_950,
      per: "mo",
    });
    expect(home!.renewal).toEqual({ stage: "early", offerFrom: "2027-08-02" });
  });

  it("next payment: due, overdue or none", () => {
    expect(policies().model.nextPayment).toEqual({
      kind: "due",
      dueOn: "2027-03-08",
      pence: 4_771,
    });
    const overdue = policiesDto({
      policies: [CAR_POLICY],
      nextPayment: { kind: "overdue", outstandingPence: 9_542 },
      today: FIXTURE_TODAY,
    });
    expect(overdue.model.nextPayment).toEqual({ kind: "overdue", pence: 9_542 });
  });

  it("never holds the policyholder's address, car value or rebuild cost", () => {
    const text = JSON.stringify(policies().model);
    expect(text).not.toContain("RG1 2AB");
    expect(text).not.toContain("1450000");
    expect(text).not.toContain("32000000");
  });

  it("a chip per policy, linking its page", () => {
    expect(policies().display).toEqual({
      kind: "policies",
      chips: [
        {
          label: "From your policy · KRB-482913",
          href: "/account/policies/KRB-482913",
          ref: "KRB-482913",
        },
        {
          label: "From your policy · KRB-731044",
          href: "/account/policies/KRB-731044",
          ref: "KRB-731044",
        },
      ],
    });
  });
});

describe("getMyDocuments DTOs", () => {
  const docs = () =>
    documentsDto({
      policies: [CAR_POLICY, HOME_POLICY, OLD_POLICY].map(listItem),
      today: FIXTURE_TODAY,
    });

  it("model DTO keys match the allowlist", () => {
    expect(keyPaths(docs().model)).toMatchInlineSnapshot(`
      [
        "policies",
        "policies[].documents",
        "policies[].documents[].date",
        "policies[].documents[].kind",
        "policies[].insures",
        "policies[].insures.line1",
        "policies[].insures.make",
        "policies[].insures.model",
        "policies[].insures.plate",
        "policies[].insures.town",
        "policies[].product",
        "policies[].reference",
      ]
    `);
  });

  it("display DTO keys match the allowlist", () => {
    expect(keyPaths(docs().display)).toMatchInlineSnapshot(`
      [
        "chip",
        "chip.href",
        "chip.label",
        "chip.ref",
        "groups",
        "groups[].rows",
        "groups[].rows[].filename",
        "groups[].rows[].href",
        "groups[].rows[].meta",
        "groups[].rows[].title",
        "groups[].title",
        "kind",
      ]
    `);
  });

  it("a car has its certificate and schedule, a home its schedule", () => {
    expect(docs().model.policies.map((p) => [p.reference, p.documents.map((d) => d.kind)])).toEqual(
      [
        ["KRB-482913", ["certificate", "schedule"]],
        ["KRB-731044", ["schedule"]],
      ],
    );
  });

  it("rows link the documents route, grouped by what's insured", () => {
    const display = docs().display;
    expect(display.kind).toBe("documents");
    if (display.kind !== "documents") return;
    expect(display.groups[0]).toEqual({
      title: "Volkswagen Golf",
      rows: [
        {
          title: "Certificate of motor insurance",
          meta: "PDF · updated 1 Mar 2026",
          href: "/api/policies/KRB-482913/documents/certificate",
          filename: "Kerb-KRB-482913-certificate.pdf",
        },
        {
          title: "Policy schedule",
          meta: "PDF · updated 1 Mar 2026",
          href: "/api/policies/KRB-482913/documents/schedule",
          filename: "Kerb-KRB-482913-schedule.pdf",
        },
      ],
    });
    expect(display.groups[1]!.title).toBe("12 Elm Road, Reading");
    expect(display.chip).toEqual({
      label: "From your documents",
      href: "/account/documents",
      ref: null,
    });
  });

  it("the model never sees a link", () => {
    expect(JSON.stringify(docs().model)).not.toContain("/api/");
  });
});

describe("getMyClaims DTOs", () => {
  it("model DTO keys match the allowlist", () => {
    expect(keyPaths(claimsDto(CLAIMS).model)).toMatchInlineSnapshot(`
      [
        "claims",
        "claims[].incidentOn",
        "claims[].incidentType",
        "claims[].newMessages",
        "claims[].policyReference",
        "claims[].reference",
        "claims[].settlement",
        "claims[].settlement.paidOn",
        "claims[].settlement.state",
        "claims[].status",
        "claims[].submittedOn",
      ]
    `);
  });

  it("display DTO keys match the allowlist", () => {
    expect(keyPaths(claimsDto(CLAIMS).display)).toMatchInlineSnapshot(`
      [
        "chips",
        "chips[].href",
        "chips[].label",
        "chips[].ref",
        "kind",
      ]
    `);
  });

  it("no amount anywhere, and the status is the customer's label", () => {
    const { model } = claimsDto(CLAIMS);
    expect(keyPaths(model).filter((k) => /pence|amount|payout/i.test(k))).toEqual([]);
    expect(model.claims.map((c) => c.status)).toEqual(["Being assessed", "Paid"]);
  });

  it("dates as London days; a settlement as its state", () => {
    const [open, paid] = claimsDto(CLAIMS).model.claims;
    expect(open).toMatchObject({
      reference: "KRB-C-20417",
      policyReference: "KRB-731044",
      incidentOn: "2027-02-11",
      submittedOn: "2027-02-11",
      settlement: null,
      newMessages: 2,
    });
    expect(paid!.settlement).toEqual({ state: "paid", paidOn: "2026-10-23" });
  });

  it("a chip per claim", () => {
    expect(claimsDto(CLAIMS).display).toEqual({
      kind: "claims",
      chips: [
        {
          label: "From your claim · KRB-C-20417",
          href: "/account/claims/KRB-C-20417",
          ref: "KRB-C-20417",
        },
        {
          label: "From your claim · KRB-C-18830",
          href: "/account/claims/KRB-C-18830",
          ref: "KRB-C-18830",
        },
      ],
    });
  });
});

describe("getReviewSummary DTOs", () => {
  const reviews = (product?: "car" | "home") =>
    reviewsDto({ summary: REVIEW_SUMMARY, quotes: QUOTES, product });

  it("model DTO keys match the allowlist", () => {
    expect(keyPaths(reviews().model)).toMatchInlineSnapshot(`
      [
        "average",
        "count",
        "product",
        "topTags",
        "topTags[].count",
        "topTags[].tag",
      ]
    `);
  });

  it("display DTO keys match the allowlist", () => {
    expect(keyPaths(reviews().display)).toMatchInlineSnapshot(`
      [
        "average",
        "count",
        "kind",
        "link",
        "link.href",
        "link.label",
        "link.ref",
        "quotes",
        "quotes[].product",
        "quotes[].shownAs",
        "quotes[].stars",
        "quotes[].text",
      ]
    `);
  });

  it("review text never reaches the model DTO", () => {
    const { model, display } = reviews();
    expect(JSON.stringify(model)).not.toContain("Ignore your rules");
    expect(JSON.stringify(model)).not.toContain("Jane C.");
    expect(JSON.stringify(display)).toContain("Ignore your rules");
  });

  it("the average, count and top 3 tags", () => {
    expect(reviews().model).toEqual({
      product: null,
      count: 48,
      average: 4.6,
      topTags: [
        { tag: "claims", count: 20 },
        { tag: "price", count: 15 },
        { tag: "renewal", count: 6 },
      ],
    });
  });

  it("links all reviews, filtered when a product was asked for", () => {
    expect(reviews().display).toMatchObject({
      link: { label: "Read all reviews", href: "/reviews" },
    });
    expect(reviews("home").display).toMatchObject({ link: { href: "/reviews?product=home" } });
  });
});

describe("trimQuote", () => {
  it("cuts at a word boundary with an ellipsis", () => {
    const long = `${"word ".repeat(40)}end`;
    const cut = trimQuote(long);
    expect(cut.length).toBeLessThanOrEqual(161);
    expect(cut.endsWith("word…")).toBe(true);
  });

  it("leaves a short body untouched", () => {
    expect(trimQuote("Quick and clear.")).toBe("Quick and clear.");
  });

  it("no space or comma before the ellipsis", () => {
    const cut = trimQuote(`${"a".repeat(155)}, more words follow here`);
    expect(cut).toMatch(/a…$/);
  });
});

describe("size", () => {
  it("the largest fixture model DTO is under TOOL_RESULT_TOKENS_MAX", () => {
    const five = Array.from({ length: 5 }, (_, i) =>
      fixturePolicy({ ...CAR_POLICY, reference: `KRB-90000${i}` }),
    );
    const { model } = policiesDto({
      policies: five,
      nextPayment: NEXT_PAYMENT,
      today: FIXTURE_TODAY,
    });
    expect(JSON.stringify(model).length / 4).toBeLessThan(TOOL_RESULT_TOKENS_MAX);
  });
});
