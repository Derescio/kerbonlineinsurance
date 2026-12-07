import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { resolveActor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, quoteItems, underwritingDecisions } from "#/server/db/schema";
import { resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import { makeCustomer, makeStaff } from "#/test/factories";
import { savedQuote, savedReferral, SAVED_AT } from "#/test/referred-quote";

import {
  staffGetReferral,
  staffListReferrals,
  staffPreviewReferral,
  staffReferralCount,
} from "./referrals";

// The staff referral queue's reads (6.11, decisions 1–8)

beforeAll(() => setUpPolicyWorld());
beforeEach(() => resetPolicyWorld());
afterAll(() => closeDb());

const db = () => getDb();

async function handler(
  roles: ("admin" | "claims_handler")[] = ["claims_handler"],
  userId?: string,
) {
  const member = await makeStaff({
    roles,
    displayName: "Sam Patel",
    staffCode: "H-004",
    ...(userId ? { userId } : {}),
  });
  return (await resolveActor(db(), member.userId, { twoFactorVerifiedAt: new Date() }))!;
}

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof AuthzError) return e.code;
    throw e;
  }
  return "OK";
}

/** Saved `minutesAgo` before SAVED_AT */
const at = (minutesAgo: number) => new Date(SAVED_AT.getTime() - minutesAgo * 60_000);

async function decide(itemId: string, outcome: "quoted" | "declined", by: string, when: Date) {
  await db()
    .update(quoteItems)
    .set({ outcome, reasonCode: outcome === "quoted" ? null : "high_insurance_group" })
    .where(eq(quoteItems.id, itemId));
  await db()
    .insert(underwritingDecisions)
    .values({
      quoteItemId: itemId,
      outcome,
      reasonCode: outcome === "quoted" ? null : "high_insurance_group",
      loadingPercent: outcome === "quoted" ? 15 : null,
      decidedBy: by,
      createdAt: when,
    });
}

describe("staffListReferrals (6.11)", () => {
  it("waiting lists referred items oldest first", async () => {
    const actor = await handler();
    const newer = await savedReferral({ product: "car" }, { now: at(10) });
    const older = await savedReferral({ product: "home" }, { now: at(60) });
    await savedQuote([{ product: "car", referred: false }]);
    const page = await staffListReferrals(actor, { status: "waiting" });
    expect(page.rows.map((r) => r.quoteItemId)).toEqual([older.itemId, newer.itemId]);
    expect(page.next).toBeNull();
    expect(page.rows[1]).toMatchObject({
      quoteReference: newer.reference,
      product: "car",
      riskLine: "Porsche 911 · KR23 PZX",
      reasonCode: "high_insurance_group",
      staffReason: "Insurance group 45, at the referral line of 45",
      coverLevel: "comprehensive",
      bundle: false,
      decision: null,
    });
    expect(page.rows[1]!.pricePence).toBeGreaterThan(0);
  });

  it("product filter", async () => {
    const actor = await handler();
    await savedReferral({ product: "car" });
    const home = await savedReferral({ product: "home" });
    const business = await savedReferral({ product: "business" });
    const homes = await staffListReferrals(actor, { status: "waiting", product: "home" });
    expect(homes.rows.map((r) => r.quoteItemId)).toEqual([home.itemId]);
    const firms = await staffListReferrals(actor, { status: "waiting", product: "business" });
    expect(firms.rows.map((r) => r.quoteItemId)).toEqual([business.itemId]);
    expect(firms.rows[0]!.riskLine).toContain("turnover");
  });

  it("a bundle with two referred items is two rows, both tagged bundle", async () => {
    const actor = await handler();
    const bundle = await savedQuote([{ product: "car" }, { product: "home" }]);
    const page = await staffListReferrals(actor, { status: "waiting" });
    expect(page.rows).toHaveLength(2);
    expect(new Set(page.rows.map((r) => r.quoteReference))).toEqual(new Set([bundle.reference]));
    expect(page.rows.every((r) => r.bundle)).toBe(true);
  });

  it("approved and declined list handler decisions newest first; the rater's own declines are left out", async () => {
    const actor = await handler();
    const a = await savedReferral({ product: "car" });
    const b = await savedReferral({ product: "car" });
    const c = await savedReferral({ product: "home" });
    await decide(a.itemId, "quoted", actor.userId, new Date("2026-12-04T10:00:00Z"));
    await decide(b.itemId, "quoted", actor.userId, new Date("2026-12-05T10:00:00Z"));
    await decide(c.itemId, "declined", actor.userId, new Date("2026-12-05T11:00:00Z"));
    const approved = await staffListReferrals(actor, { status: "approved" });
    expect(approved.rows.map((r) => r.quoteItemId)).toEqual([b.itemId, a.itemId]);
    expect(approved.rows[0]!.decision).toMatchObject({
      outcome: "quoted",
      loadingPercent: 15,
      by: { name: "Sam Patel", code: "H-004" },
    });
    const declined = await staffListReferrals(actor, { status: "declined" });
    expect(declined.rows.map((r) => r.quoteItemId)).toEqual([c.itemId]);
    expect(declined.rows[0]!.decision).toMatchObject({
      outcome: "declined",
      reasonCode: "high_insurance_group",
    });
    expect((await staffListReferrals(actor, { status: "waiting" })).rows).toEqual([]);
  });

  it("keyset paging with equal times", async () => {
    const actor = await handler();
    const customer = await makeCustomer();
    const ids = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const r = await savedReferral({ product: "car" }, { customerId: customer.id });
      ids.add(r.itemId);
    }
    const seen: string[] = [];
    let page = await staffListReferrals(actor, { status: "waiting" });
    seen.push(...page.rows.map((r) => r.quoteItemId));
    expect(page.rows).toHaveLength(25);
    while (page.next) {
      page = await staffListReferrals(actor, { status: "waiting", after: page.next });
      seen.push(...page.rows.map((r) => r.quoteItemId));
    }
    expect(seen).toHaveLength(30);
    expect(new Set(seen)).toEqual(ids);
  });

  it("own referrals are left out of list and counts", async () => {
    const owner = await makeCustomer();
    const actor = await handler(["admin"], owner.userId);
    await savedReferral({ product: "car" }, { customerId: owner.id });
    const other = await savedReferral({ product: "car" });
    const page = await staffListReferrals(actor, { status: "waiting" });
    expect(page.rows.map((r) => r.quoteItemId)).toEqual([other.itemId]);
    expect(await staffReferralCount(actor, {})).toEqual({ waiting: 1 });
  });

  it("over thirty days flagged", async () => {
    const actor = await handler();
    await savedReferral({ product: "car" }, { now: new Date(Date.now() - 31 * 86_400_000) });
    await savedReferral({ product: "car" }, { now: new Date(Date.now() - 2 * 86_400_000) });
    const page = await staffListReferrals(actor, { status: "waiting" });
    expect(page.rows.map((r) => r.overThirtyDays)).toEqual([true, false]);
  });

  it("refuses a customer", async () => {
    const customer = await makeCustomer();
    const actor = (await resolveActor(db(), customer.userId))!;
    expect(await codeOf(staffListReferrals(actor, { status: "waiting" }))).toBe("FORBIDDEN");
  });
});

describe("staffGetReferral (6.11)", () => {
  it("the view has the risk, the price, the sibling and the history", async () => {
    const actor = await handler();
    const bundle = await savedQuote([{ product: "car" }, { product: "home" }]);
    const view = await staffGetReferral(actor, { reference: bundle.reference, product: "home" });
    expect(view).toMatchObject({
      quoteItemId: bundle.items.get("home"),
      product: "home",
      outcome: "referred",
      reasonCode: "high_rebuild_cost",
      staffReason: "Rebuild cost £1,200,000, above the referral line of £1,000,000",
      startDate: "2026-12-15",
      risk: { kind: "home", rebuildCostPence: 120_000_000, postcodeDistrict: "LS6" },
      sibling: { product: "car", riskLine: "Porsche 911 · KR23 PZX", outcome: "referred" },
    });
    expect(view.price!.premiumPence).toBeGreaterThan(0);
    expect(view.price!.totalPence).toBe(
      view.price!.premiumPence +
        view.price!.addons.reduce((s, a) => s + a.pricePence, 0) +
        view.price!.iptPence +
        view.price!.feePence,
    );
    expect(view.history).toEqual([
      expect.objectContaining({
        outcome: "referred",
        by: "rater",
        reasonCode: "high_rebuild_cost",
      }),
    ]);
    expect(view.customer.email).toContain("@");
  });

  it("a car shows its drivers with their ages on the day it was saved", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car", dateOfBirth: "1980-12-03" });
    const view = await staffGetReferral(actor, { reference: r.reference, product: "car" });
    expect(view.risk).toMatchObject({
      kind: "car",
      make: "Porsche",
      insuranceGroup: 45,
      drivers: [{ name: "Marcus Hale", isMain: true, age: 45 }],
    });
  });

  it("opening twice in 15 minutes writes one referral.viewed", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    await staffGetReferral(actor, { reference: r.reference, product: "car" });
    await staffGetReferral(actor, { reference: r.reference, product: "car" });
    const rows = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "referral.viewed"), eq(auditLog.entityId, r.itemId)));
    expect(rows).toHaveLength(1);
  });

  it("refuses your own referral and a product the quote doesn't have", async () => {
    const owner = await makeCustomer();
    const actor = await handler(["admin"], owner.userId);
    const own = await savedReferral({ product: "car" }, { customerId: owner.id });
    expect(
      await codeOf(staffGetReferral(actor, { reference: own.reference, product: "car" })),
    ).toBe("CONFLICT_OF_INTEREST");
    const other = await savedReferral({ product: "car" });
    expect(
      await codeOf(staffGetReferral(actor, { reference: other.reference, product: "home" })),
    ).toBe("NOT_FOUND");
  });
});

describe("staffPreviewReferral (6.11)", () => {
  it("prices with the loading and writes nothing", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    const view = await staffGetReferral(actor, { reference: r.reference, product: "car" });
    const none = await staffPreviewReferral(actor, { quoteItemId: r.itemId, loadingPercent: 0 });
    expect(none.premiumPence).toBe(view.price!.premiumPence);
    expect(none.totalPence).toBe(view.price!.totalPence);
    const loaded = await staffPreviewReferral(actor, { quoteItemId: r.itemId, loadingPercent: 20 });
    // Loaded on the unrounded base, so within a penny of 1.2 × the stored premium
    expect(
      Math.abs(loaded.premiumPence - Math.round(view.price!.premiumPence * 1.2)),
    ).toBeLessThanOrEqual(1);
    expect(loaded.totalPence).toBeGreaterThan(none.totalPence);
    const [item] = await db().select().from(quoteItems).where(eq(quoteItems.id, r.itemId));
    expect(item!.outcome).toBe("referred");
  });

  it("refuses a loading outside 0–100", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    expect(
      await codeOf(staffPreviewReferral(actor, { quoteItemId: r.itemId, loadingPercent: 101 })),
    ).toBe("NOT_FOUND");
  });
});
