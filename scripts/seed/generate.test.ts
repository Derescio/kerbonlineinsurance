import { describe, expect, it } from "vite-plus/test";

import { OPEN_CLAIM_STATUSES } from "#/server/account/constants";
import { CLAIM_DECLINE_REASONS, reviewTags } from "#/server/db/schema/values";
import { expandCatalogue } from "#/server/reference/catalogue/expand";
import { CATALOGUE_SOURCES } from "#/server/reference/catalogue/index";
import { RATING_SOURCES } from "#/server/reference/rating/index";

import { acquisitionInput } from "#/features/quote/acquisition";

import { generateSeed } from "./generate.ts";
import { SEED_FROM, SEED_TO } from "./random.ts";
import type { SeedContext, SeedPlan } from "./types.ts";

const hex = (n: number) => n.toString(16).padStart(12, "0");

function context(crowdSize: number): SeedContext {
  return {
    catalogue: expandCatalogue(CATALOGUE_SOURCES).map((row, i) => ({
      ...row,
      id: `00000000-0000-4000-8000-${hex(i)}`,
    })),
    versions: {
      car: { id: "00000000-0000-4000-8000-c00000000001", source: RATING_SOURCES[0]! },
      home: { id: "00000000-0000-4000-8000-c00000000002", source: RATING_SOURCES[1]! },
      business: { id: "00000000-0000-4000-8000-c00000000003", source: RATING_SOURCES[2]! },
    },
    inbox: { local: "damionwilson", domain: "opsedsolutions.com" },
    crowdSize,
  };
}

const plan = generateSeed(context(50));
const castUser = (p: SeedPlan, role: string) => p.users.find((u) => u.cast === role)!;
const customerOf = (p: SeedPlan, userId: string) => p.customers.find((c) => c.userId === userId)!;

describe("generateSeed", () => {
  it("is deterministic", () => {
    expect(generateSeed(context(50))).toEqual(plan);
  });

  it("keeps the first customers identical when the crowd grows", () => {
    const bigger = generateSeed(context(60));
    expect(bigger.customers.slice(0, plan.customers.length)).toEqual(plan.customers);
    expect(bigger.quotes.slice(0, plan.quotes.length)).toEqual(plan.quotes);
  });

  it("fills every table", () => {
    for (const [table, rows] of Object.entries(plan)) {
      expect(rows.length, table).toBeGreaterThan(0);
    }
    expect(plan.accountClosures.some((c) => c.cancelledAt)).toBe(true);
    expect(plan.accountClosures.some((c) => c.closedAt)).toBe(true);
  });

  it("reconciles every quote", () => {
    for (const quote of plan.quotes) {
      // Only quoted items count (5.4): a referred item keeps its tier but adds nothing until approved
      const items = plan.quoteItems.filter((i) => i.quoteId === quote.id && i.outcome === "quoted");
      const selected = items.flatMap((item) =>
        plan.quoteItemOptions.filter((o) => o.id === item.selectedOptionId),
      );
      const addons = plan.quoteItemAddons.filter(
        (a) => a.selected && items.some((i) => i.id === a.quoteItemId),
      );
      const subtotal =
        selected.reduce((sum, o) => sum + o.annualPremiumPence, 0) +
        addons.reduce((sum, a) => sum + a.annualPricePence, 0);
      expect(quote.subtotalPence, quote.reference).toBe(subtotal);
      expect(quote.totalPence).toBe(
        quote.subtotalPence! - quote.bundleDiscountPence! + quote.feesPence! + quote.iptPence!,
      );
    }
  });

  it("has each cast member once", () => {
    for (const role of [
      "customer-a",
      "customer-b",
      "business",
      "closure-settled",
      "closure-held",
      "handler",
      "admin",
    ]) {
      expect(
        plan.users.filter((u) => u.cast === role),
        role,
      ).toHaveLength(1);
    }
    expect(castUser(plan, "customer-a").email).toBe("damionwilson+customer-a@opsedsolutions.com");
  });

  it("gives the cast their stories", () => {
    const handler = castUser(plan, "handler");
    const claimsOf = (role: string) =>
      plan.claims.filter((c) => c.customerId === customerOf(plan, castUser(plan, role).id).id);

    const b = claimsOf("customer-b");
    expect(b.map((c) => c.status)).toEqual(["assessing"]);
    expect(b[0]!.assignedHandlerId).toBe(handler.id);

    const held = claimsOf("closure-held");
    expect(held.some((c) => (OPEN_CLAIM_STATUSES as readonly string[]).includes(c.status!))).toBe(
      true,
    );
    expect(claimsOf("closure-settled").map((c) => c.status)).toEqual(["settled"]);

    const a = customerOf(plan, castUser(plan, "customer-a").id);
    expect(plan.bundles.filter((b) => b.customerId === a.id)).toHaveLength(1);
    expect(
      plan.reviews.filter((r) => r.customerId === a.id && r.status === "published"),
    ).toHaveLength(1);

    const business = customerOf(plan, castUser(plan, "business").id);
    const quoteIds = plan.quotes.filter((q) => q.customerId === business.id).map((q) => q.id);
    const referred = plan.quoteItems.filter(
      (i) => quoteIds.includes(i.quoteId) && i.outcome === "referred",
    );
    expect(referred).toHaveLength(1);
    expect(
      plan.underwritingDecisions.filter((d) => d.quoteItemId === referred[0]!.id),
    ).toHaveLength(1);
  });

  it("gives every seeded review known tags", () => {
    expect(plan.reviews.length).toBeGreaterThan(0);
    for (const review of plan.reviews) {
      for (const tag of review.tags ?? []) expect(reviewTags).toContain(tag);
    }
    expect(plan.reviews.some((r) => r.tags?.includes("claims"))).toBe(true);
  });

  it("keeps every createdAt inside the window", () => {
    for (const [table, rows] of Object.entries(plan)) {
      if (table === "audit") continue;
      for (const row of rows as { createdAt?: Date }[]) {
        if (!row.createdAt) continue;
        expect(row.createdAt.getTime(), table).toBeGreaterThanOrEqual(SEED_FROM.getTime());
        expect(row.createdAt.getTime(), table).toBeLessThanOrEqual(SEED_TO.getTime());
      }
    }
  });

  it("keeps cause before effect at full size: bought before cover starts, cover before incidents", () => {
    const full = generateSeed(context(2000));
    const policyById = new Map(full.policies.map((p) => [p.id, p]));
    for (const p of full.policies) {
      expect(p.startsOn! >= p.createdAt!.toISOString().slice(0, 10), p.reference).toBe(true);
    }
    for (const c of full.claims) {
      if (!c.incidentAt) continue;
      const policy = policyById.get(c.policyId)!;
      expect(c.incidentAt.toISOString().slice(0, 10) >= policy.startsOn!, c.reference).toBe(true);
    }
  });

  it("keeps car's answers: one car prior claim per main-driver claim, and each driver's licence, status and relationship (5.7c)", () => {
    const carItems = plan.quoteItems.filter((i) => i.product === "car");
    expect(carItems.length).toBeGreaterThan(0);
    for (const item of carItems) {
      const drivers = plan.drivers.filter((d) => d.quoteItemId === item.id);
      const main = drivers.find((d) => d.isMain)!;
      const claims = plan.priorClaims.filter((c) => c.quoteItemId === item.id);
      expect(claims).toHaveLength(main.pastClaims!);
      expect(claims.every((c) => c.product === "car" && c.fault && c.status == null)).toBe(true);
      expect(main).toMatchObject({ licenceType: "full_uk", relationship: null });
      for (const d of drivers) expect(d.employmentStatus).toBeTruthy();
      for (const d of drivers.filter((x) => !x.isMain)) expect(d.relationship).toBeTruthy();
    }
    expect(plan.priorClaims.some((c) => c.product === "car")).toBe(true);
  });

  it("gives every seeded home its policyholder's employment (5.7c)", () => {
    expect(plan.properties.length).toBeGreaterThan(0);
    for (const home of plan.properties) {
      expect(home.employmentStatus).toBeTruthy();
      expect(home.occupation).toBeTruthy();
    }
  });

  it("uses the 9-range references", () => {
    for (const q of plan.quotes) expect(q.reference).toMatch(/^KRB-Q-9[0-9]{4}$/);
    for (const p of plan.policies) expect(p.reference).toMatch(/^KRB-9[0-9]{5}$/);
    for (const c of plan.claims) expect(c.reference).toMatch(/^KRB-C-9[0-9]{4}$/);
  });

  it("never has staff work on their own records", () => {
    const userOfCustomer = new Map(plan.customers.map((c) => [c.id, c.userId]));
    for (const claim of plan.claims) {
      if (claim.assignedHandlerId) {
        expect(claim.assignedHandlerId).not.toBe(userOfCustomer.get(claim.customerId));
      }
    }
    const customerOfQuote = new Map(plan.quotes.map((q) => [q.id, q.customerId]));
    const quoteOfItem = new Map(plan.quoteItems.map((i) => [i.id, i.quoteId]));
    for (const d of plan.underwritingDecisions) {
      if (!d.decidedBy) continue;
      const customer = customerOfQuote.get(quoteOfItem.get(d.quoteItemId!)!);
      expect(d.decidedBy).not.toBe(userOfCustomer.get(customer!));
    }
  });

  it("scrubs closed accounts the way 4.7 does", () => {
    const closed = plan.accountClosures.filter((c) => c.closedAt);
    for (const closure of closed) {
      const user = plan.users.find((u) => u.id === closure.userId)!;
      expect(user.scrubbed).toBe(true);
      expect(user.email).toBe(`closed+${user.id}@closed.invalid`);
      expect(plan.notifications.some((n) => n.userId === user.id)).toBe(false);
      expect(closure.closesAt!.getTime() - closure.requestedAt!.getTime()).toBe(30 * 86_400_000);
    }
  });

  describe("claims by product (6.4)", () => {
    const full = generateSeed(context(2000));
    const productOf = new Map(full.policies.map((p) => [p.id, p.product]));

    it("home claims use only home types, and car claims only car types", () => {
      const car = ["collision", "theft", "glass", "other"];
      const home = ["escape_of_water", "fire", "theft", "storm", "accidental_damage", "other"];
      const homeTypes = new Set<string>();
      for (const c of full.claims) {
        const allowed = productOf.get(c.policyId) === "car" ? car : home;
        expect(allowed, c.reference).toContain(c.incidentType);
        if (productOf.get(c.policyId) === "home") homeTypes.add(c.incidentType);
      }
      expect(homeTypes.has("escape_of_water")).toBe(true);
      expect(homeTypes.has("accidental_damage")).toBe(true);
    });

    describe("the claim page's notifications and reasons (6.6)", () => {
      const sent = full.claims.filter((c) => c.status !== "draft");
      const byRef = new Map(full.claims.map((c) => [c.reference, c]));
      const claimNotes = full.notifications.filter((n) => n.type.startsWith("claim."));
      const refOf = (n: { linkPath?: string | null }) => (n.linkPath ?? "").split("/").at(-1)!;
      const ofType = (type: string, claimId: string | undefined) =>
        claimNotes.filter((n) => n.type === type && byRef.get(refOf(n))?.id === claimId);
      const reached = (claimId: string | undefined, to: string) =>
        full.claimEvents.some(
          (e) => e.claimId === claimId && e.type === "status_changed" && e.toStatus === to,
        );

      it("every claim notification links to /account/claims/{reference} of a real claim", () => {
        expect(claimNotes.length).toBeGreaterThan(0);
        for (const n of claimNotes) {
          expect(n.linkPath, n.title).toMatch(/^\/account\/claims\/KRB-C-\d{5}$/);
          expect(byRef.has(refOf(n)), refOf(n)).toBe(true);
        }
      });

      it("each sent claim has one claim.received; each assessed claim one claim.message; each settled claim one claim.paid", () => {
        for (const c of sent) {
          expect(ofType("claim.received", c.id), c.reference).toHaveLength(1);
          expect(ofType("claim.message", c.id), c.reference).toHaveLength(
            reached(c.id, "assessing") ? 1 : 0,
          );
          expect(ofType("claim.paid", c.id), c.reference).toHaveLength(
            c.status === "settled" ? 1 : 0,
          );
        }
        const paid = claimNotes.find((n) => n.type === "claim.paid");
        expect(paid?.title).toBe("Your payout was paid");
        expect(paid?.body).toMatch(/^£[\d,]+\.\d{2} was paid for KRB-C-\d{5}\.$/);
      });

      it("every declined claim's status_changed → declined event has a note", () => {
        const declined = full.claimEvents.filter(
          (e) => e.type === "status_changed" && e.toStatus === "declined",
        );
        expect(declined.length).toBeGreaterThan(0);
        for (const e of declined) expect(e.note).toBeTruthy();
      });

      it("every seeded decline carries a listed reason code (6.10)", () => {
        const declined = full.claimEvents.filter(
          (e) => e.type === "status_changed" && e.toStatus === "declined",
        );
        for (const e of declined) expect(CLAIM_DECLINE_REASONS).toContain(e.reason);
      });
    });

    it("no policy has more than one draft", () => {
      const drafts = full.claims.filter((c) => c.status === "draft").map((c) => c.policyId);
      expect(new Set(drafts).size).toBe(drafts.length);
    });

    it("home chips are set only on home claims", () => {
      let homeChips = 0;
      for (const c of full.claims) {
        const chips = [c.someoneElseResponsible, c.homeUninhabitable, c.emergencyRepairsDone];
        if (productOf.get(c.policyId) === "car")
          expect(chips.some(Boolean), c.reference).toBe(false);
        else if (chips.some(Boolean)) homeChips++;
      }
      expect(homeChips).toBeGreaterThan(0);
    });
  });
});

// 6.14: where each synthetic quote came from, with shares and conversion by channel
describe("acquisition channels (6.14)", () => {
  const full = generateSeed(context(2000));
  const firstOf = new Map<string, string>();
  for (const q of [...full.quotes].sort(
    (x, y) => x.createdAt!.getTime() - y.createdAt!.getTime(),
  )) {
    if (!firstOf.has(q.customerId)) firstOf.set(q.customerId, q.id!);
  }
  const productsOf = new Map<string, string[]>();
  for (const item of full.quoteItems) {
    productsOf.set(item.quoteId, [...(productsOf.get(item.quoteId) ?? []), item.product]);
  }
  const share = (quotes: typeof full.quotes, channel: string) =>
    (100 * quotes.filter((q) => q.acquisitionChannel === channel).length) / quotes.length;

  it("every quote has an acquisition the database accepts", () => {
    for (const q of full.quotes) {
      const acquisition = {
        channel: q.acquisitionChannel,
        platform: q.acquisitionPlatform ?? null,
        campaign: q.acquisitionCampaign ?? null,
      };
      expect(acquisitionInput.safeParse(acquisition).success, JSON.stringify(acquisition)).toBe(
        true,
      );
    }
  });

  it("channel shares land near the config", () => {
    const newCar = full.quotes.filter(
      (q) => firstOf.get(q.customerId) === q.id && productsOf.get(q.id!)?.[0] === "car",
    );
    expect(share(newCar, "comparison_site")).toBeGreaterThan(50);
    expect(share(newCar, "comparison_site")).toBeLessThan(60);
    expect(share(newCar, "email")).toBe(0);
    const existing = full.quotes.filter((q) => firstOf.get(q.customerId) !== q.id);
    expect(share(existing, "email")).toBeGreaterThan(40);
    expect(share(existing, "email")).toBeLessThan(50);
    const business = full.quotes.filter((q) => productsOf.get(q.id!)?.[0] === "business");
    expect(share(business, "comparison_site")).toBe(0);
  });

  it("comparison sites convert least and email or direct best", () => {
    const bought = new Set(full.policies.map((p) => p.quoteId));
    const rate = (channel: string) => {
      const priced = full.quotes.filter(
        (q) => q.acquisitionChannel === channel && productsOf.has(q.id!),
      );
      return priced.filter((q) => bought.has(q.id!)).length / priced.length;
    };
    const rates = Object.fromEntries(
      [
        "comparison_site",
        "paid_search",
        "paid_social",
        "affiliate",
        "email",
        "organic",
        "direct",
      ].map((c) => [c, rate(c)]),
    );
    const others = Object.entries(rates).filter(([c]) => c !== "comparison_site");
    for (const [channel, r] of others) expect(r, channel).toBeGreaterThan(rates.comparison_site!);
    const best = Math.max(...Object.values(rates));
    expect(Math.max(rates.email!, rates.direct!)).toBe(best);
  });

  it("quote.started carries the quote's acquisition", () => {
    const byId = new Map(full.quotes.map((q) => [q.id, q]));
    const starts = full.events.filter((e) => e.name === "quote.started");
    expect(starts.length).toBe(full.quotes.length);
    for (const e of starts.slice(0, 500)) {
      const q = byId.get(e.entityId!)!;
      expect(e.properties).toMatchObject({
        channel: q.acquisitionChannel,
        platform: q.acquisitionPlatform ?? null,
        campaign: q.acquisitionCampaign ?? null,
        district: q.postcode.split(" ")[0],
      });
      expect(["car", "home", "business"]).toContain((e.properties as { product: string }).product);
    }
  });
});
