import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { resolveActor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { todayIso } from "#/features/quote/schemas/dates";
import { REFERRAL_DECIDED } from "#/features/staff/referrals/types";
import { NOT_FRESH } from "#/features/staff/types";
import type { ReasonCode } from "#/server/db/schema/values";
import {
  auditLog,
  deletedRows,
  jobs,
  notifications,
  quoteItemAddons,
  quoteItemFactors,
  quoteItemOptions,
  quoteItems,
  quotes,
  underwritingDecisions,
} from "#/server/db/schema";
import { resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import { makeCustomer, makePolicy, makeStaff } from "#/test/factories";
import { quoteRow, savedQuote, savedReferral, SAVED_AT } from "#/test/referred-quote";

import {
  staffDecideReferral,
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

  it("a malformed cursor is not found, not a crash", async () => {
    const actor = await handler();
    const at = new Date().toISOString();
    expect(
      await codeOf(staffListReferrals(actor, { status: "waiting", after: { at, id: "nope" } })),
    ).toBe("NOT_FOUND");
    expect(
      await codeOf(staffListReferrals(actor, { status: "approved", after: { at, id: "abc" } })),
    ).toBe("NOT_FOUND");
    expect(
      await codeOf(
        staffListReferrals(actor, {
          status: "declined",
          after: { at, id: "99999999999999999999999" },
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("decided keyset paging with equal times", async () => {
    const actor = await handler();
    const customer = await makeCustomer();
    const when = new Date("2026-12-05T10:00:00Z");
    const ids = new Set<string>();
    for (let i = 0; i < 27; i++) {
      const r = await savedReferral({ product: "car" }, { customerId: customer.id });
      await decide(r.itemId, "quoted", actor.userId, when);
      ids.add(r.itemId);
    }
    const seen: string[] = [];
    let page = await staffListReferrals(actor, { status: "approved" });
    seen.push(...page.rows.map((r) => r.quoteItemId));
    while (page.next) {
      page = await staffListReferrals(actor, { status: "approved", after: page.next });
      seen.push(...page.rows.map((r) => r.quoteItemId));
    }
    expect(seen).toHaveLength(27);
    expect(new Set(seen)).toEqual(ids);
  });

  it("renewal items never appear, and can't be opened or decided", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    const policy = await makePolicy({ product: "car" });
    await db()
      .update(quoteItems)
      .set({ renewalOfPolicyId: policy.id })
      .where(eq(quoteItems.id, r.itemId));
    expect((await staffListReferrals(actor, { status: "waiting" })).rows).toEqual([]);
    expect(await staffReferralCount(actor, {})).toEqual({ waiting: 0 });
    expect(await codeOf(staffGetReferral(actor, { reference: r.reference, product: "car" }))).toBe(
      "NOT_FOUND",
    );
    expect(await codeOf(approve(actor, r.itemId, 0))).toBe("NOT_FOUND");
  });

  it("an item marked referred with no decision row is still listed", async () => {
    const actor = await handler();
    const q = await savedQuote([{ product: "car", referred: false }]);
    const itemId = q.items.get("car")!;
    await db()
      .update(quoteItems)
      .set({ outcome: "referred", reasonCode: "high_vehicle_value" })
      .where(eq(quoteItems.id, itemId));
    const page = await staffListReferrals(actor, { status: "waiting" });
    expect(page.rows.map((r) => r.quoteItemId)).toEqual([itemId]);
    expect(await staffReferralCount(actor, {})).toEqual({ waiting: 1 });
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

describe("the price card's saving (6.11 preview check)", () => {
  it("shows the multi-policy saving, and its total matches the preview and the approved quote", async () => {
    const actor = await handler();
    const customer = await makeCustomer();
    await makePolicy({ customerId: customer.id, product: "home" });
    const r = await savedReferral({ product: "car" }, { customerId: customer.id });
    const waiting = await staffGetReferral(actor, { reference: r.reference, product: "car" });
    expect(waiting.price!.savingPence).toBeGreaterThan(0);
    expect(waiting.price!.savingLabel).toBe("Multi-policy saving");
    const preview = await staffPreviewReferral(actor, { quoteItemId: r.itemId, loadingPercent: 0 });
    expect(waiting.price!.totalPence).toBe(preview.totalPence);
    await approve(actor, r.itemId, 20);
    const approved = await staffGetReferral(actor, { reference: r.reference, product: "car" });
    expect(approved.price!.totalPence).toBe((await quoteRow(r.quoteId)).totalPence);
  });

  it("no saving without another product", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    const view = await staffGetReferral(actor, { reference: r.reference, product: "car" });
    expect(view.price!.savingPence).toBe(0);
  });
});

describe("search and reasons by product (6.11 preview check)", () => {
  it("searches by customer name or quote reference", async () => {
    const actor = await handler();
    const taurrean = await makeCustomer({ firstName: "Taurrean", lastName: "Allen" });
    const mine = await savedReferral({ product: "car" }, { customerId: taurrean.id });
    await savedReferral({ product: "car" });
    const byName = await staffListReferrals(actor, { status: "waiting", q: "taurrean all" });
    expect(byName.rows.map((r) => r.quoteItemId)).toEqual([mine.itemId]);
    const byRef = await staffListReferrals(actor, { status: "waiting", q: mine.reference });
    expect(byRef.rows.map((r) => r.quoteItemId)).toEqual([mine.itemId]);
    const wild = await staffListReferrals(actor, { status: "waiting", q: "%" });
    expect(wild.rows).toEqual([]);
  });

  it("refuses a decline reason from another product", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "home" });
    const result = await decideCall(actor, {
      decision: "decline",
      quoteItemId: r.itemId,
      reasonCode: "high_insurance_group",
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fields: { reasonCode: expect.any(String) } },
    });
    expect((await itemOf(r.itemId)).outcome).toBe("referred");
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

// Deciding a referral (6.11, decisions 10–12 and 15)

const ctx = { headers: new Headers() };

const decideCall = (
  actor: Awaited<ReturnType<typeof handler>>,
  input: Parameters<typeof staffDecideReferral>[1]["input"],
  key: string = randomUUID(),
) => staffDecideReferral(actor, { input, idempotencyKey: key }, ctx);

const approve = (
  actor: Awaited<ReturnType<typeof handler>>,
  quoteItemId: string,
  loadingPercent = 0,
  key?: string,
) => decideCall(actor, { decision: "approve", quoteItemId, loadingPercent }, key);

const decline = (
  actor: Awaited<ReturnType<typeof handler>>,
  quoteItemId: string,
  // A reason every product may be declined with (6.11 preview check: reasons are per product)
  reasonCode: ReasonCode = "premium_above_max",
) => decideCall(actor, { decision: "decline", quoteItemId, reasonCode });

async function itemOf(id: string) {
  const [row] = await db().select().from(quoteItems).where(eq(quoteItems.id, id));
  return row!;
}
async function optionsOf(id: string) {
  return db().select().from(quoteItemOptions).where(eq(quoteItemOptions.quoteItemId, id));
}
async function selectedPremium(id: string) {
  const item = await itemOf(id);
  const [option] = await db()
    .select()
    .from(quoteItemOptions)
    .where(eq(quoteItemOptions.id, item.selectedOptionId!));
  return option!.annualPremiumPence;
}
async function referredPremium(id: string) {
  const item = await itemOf(id);
  const [option] = await db()
    .select()
    .from(quoteItemOptions)
    .where(eq(quoteItemOptions.id, item.selectedOptionId!));
  return option!.annualPremiumPence;
}
const decisionsOf = (id: string) =>
  db().select().from(underwritingDecisions).where(eq(underwritingDecisions.quoteItemId, id));
const bellsFor = (userId: string) =>
  db().select().from(notifications).where(eq(notifications.userId, userId));
const emailJobs = () => db().select().from(jobs).where(eq(jobs.type, "email.send"));

describe("staffDecideReferral (6.11)", () => {
  it("approve re-prices with the loading, replaces the price rows and re-totals", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    const before = await referredPremium(r.itemId);
    const oldIds = (await optionsOf(r.itemId)).map((o) => o.id);

    const result = await approve(actor, r.itemId, 20);
    expect(result).toMatchObject({ ok: true, data: { quoteItemId: r.itemId, outcome: "quoted" } });

    const item = await itemOf(r.itemId);
    expect(item).toMatchObject({ outcome: "quoted", reasonCode: null });
    expect(
      Math.abs((await selectedPremium(r.itemId)) - Math.round(before * 1.2)),
    ).toBeLessThanOrEqual(1);
    const options = await optionsOf(r.itemId);
    expect(options.some((o) => oldIds.includes(o.id))).toBe(false);
    const deleted = await db()
      .select()
      .from(deletedRows)
      .where(eq(deletedRows.tableName, "quote_item_options"));
    expect(deleted.map((d) => d.rowId)).toEqual(expect.arrayContaining(oldIds));
    const factors = await db()
      .select()
      .from(quoteItemFactors)
      .where(eq(quoteItemFactors.quoteItemId, r.itemId));
    expect(factors.map((f) => f.factor)).toContain("underwriter_loading");

    const quote = await quoteRow(r.quoteId);
    expect(quote.status).toBe("priced");
    expect(quote.totalPence).toBe(
      quote.subtotalPence! - quote.bundleDiscountPence! + quote.feesPence! + quote.iptPence!,
    );
    if (result.ok) expect(result.data.totalPence).toBe(quote.totalPence);
    const days = (quote.validUntil.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    expect(await decisionsOf(r.itemId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ outcome: "quoted", loadingPercent: 20, decidedBy: actor.userId }),
      ]),
    );
    const audits = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "referral.approved"));
    expect(audits).toHaveLength(1);
    const customer = await db().query.customers.findFirst({
      where: (c, { eq: e }) => e(c.id, r.customerId),
    });
    expect(await bellsFor(customer!.userId)).toEqual([
      expect.objectContaining({
        type: "referral.decided",
        title: "Your quote has been reviewed",
        body: "Good news: we can offer you cover.",
        linkPath: "/quote/retrieve",
      }),
    ]);
    expect((await emailJobs()).map((j) => (j.payload as { template: string }).template)).toEqual([
      "referral_approved",
    ]);
  });

  it("a birthday while waiting doesn't move the price", async () => {
    const actor = await handler();
    // 49 on the day it was saved (1 Dec), 50 by now: a different age band
    const r = await savedReferral({ product: "car", dateOfBirth: "1976-12-03" });
    const before = await referredPremium(r.itemId);
    await approve(actor, r.itemId, 0);
    expect(await selectedPremium(r.itemId)).toBe(before);
  });

  it("approval after 30 days renews validity and start date", async () => {
    const actor = await handler();
    const r = await savedReferral(
      { product: "car" },
      { now: new Date(Date.now() - 40 * 86_400_000) },
    );
    await db()
      .update(quoteItems)
      .set({ startDate: "2026-10-01" })
      .where(eq(quoteItems.id, r.itemId));
    await approve(actor, r.itemId, 0);
    expect((await itemOf(r.itemId)).startDate).toBe(todayIso(new Date()));
    expect((await quoteRow(r.quoteId)).validUntil.getTime()).toBeGreaterThan(Date.now());
  });

  it("decline sets the code, unselects the tier and add-ons, and the quote is declined", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    const result = await decline(actor, r.itemId, "high_insurance_group");
    expect(result).toMatchObject({ ok: true, data: { outcome: "declined", totalPence: null } });
    expect(await itemOf(r.itemId)).toMatchObject({
      outcome: "declined",
      reasonCode: "high_insurance_group",
      selectedOptionId: null,
    });
    const addons = await db()
      .select()
      .from(quoteItemAddons)
      .where(eq(quoteItemAddons.quoteItemId, r.itemId));
    expect(addons.every((a) => !a.selected)).toBe(true);
    expect((await quoteRow(r.quoteId)).status).toBe("declined");
    expect((await emailJobs()).map((j) => (j.payload as { template: string }).template)).toEqual([
      "referral_declined",
    ]);
  });

  it("bundle: the first decision tells nobody", async () => {
    const actor = await handler();
    const b = await savedQuote([{ product: "car" }, { product: "home" }]);
    await approve(actor, b.items.get("car")!, 0);
    expect((await quoteRow(b.quoteId)).status).toBe("referred");
    expect(await db().select().from(notifications)).toEqual([]);
    expect(await emailJobs()).toEqual([]);
  });

  it("bundle: approve and approve gets the discount, with one bell and one email", async () => {
    const actor = await handler();
    const b = await savedQuote([{ product: "car" }, { product: "home" }]);
    await approve(actor, b.items.get("car")!, 0);
    await approve(actor, b.items.get("home")!, 0);
    const quote = await quoteRow(b.quoteId);
    expect(quote.status).toBe("priced");
    expect(quote.bundleDiscountPence).toBeGreaterThan(0);
    expect(await db().select().from(notifications)).toHaveLength(1);
    expect(await emailJobs()).toHaveLength(1);
  });

  it("bundle: approve and decline drops it, and the total is the approved item alone", async () => {
    const actor = await handler();
    const b = await savedQuote([{ product: "car" }, { product: "home" }]);
    await approve(actor, b.items.get("car")!, 0);
    await decline(actor, b.items.get("home")!);
    const quote = await quoteRow(b.quoteId);
    expect(quote.status).toBe("priced");
    expect(quote.bundleDiscountPence).toBe(0);
    const view = await staffGetReferral(actor, { reference: b.reference, product: "car" });
    expect(quote.totalPence).toBe(view.price!.totalPence);
    const [job] = await emailJobs();
    expect((job!.payload as { template: string }).template).toBe("referral_approved");
  });

  it("bundle: a decline that leaves the quote buyable renews its validity", async () => {
    const actor = await handler();
    const b = await savedQuote([{ product: "car" }, { product: "home" }]);
    await approve(actor, b.items.get("car")!, 0);
    // Weeks later: the approval's 30 days have run out before the home is decided
    await db()
      .update(quotes)
      .set({ validUntil: new Date(Date.now() - 86_400_000) })
      .where(eq(quotes.id, b.quoteId));
    await decline(actor, b.items.get("home")!);
    const quote = await quoteRow(b.quoteId);
    expect(quote.status).toBe("priced");
    expect(quote.validUntil.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
  });

  it("a business item approves from its rebuilt inputs", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "business" });
    const before = await referredPremium(r.itemId);
    await approve(actor, r.itemId, 10);
    expect((await itemOf(r.itemId)).outcome).toBe("quoted");
    expect(
      Math.abs((await selectedPremium(r.itemId)) - Math.round(before * 1.1)),
    ).toBeLessThanOrEqual(1);
  });

  it("multi-policy saving applies when the customer holds the other product at approval", async () => {
    const actor = await handler();
    const customer = await makeCustomer();
    await makePolicy({ customerId: customer.id, product: "home" });
    const r = await savedReferral({ product: "car" }, { customerId: customer.id });
    await approve(actor, r.itemId, 0);
    const quote = await quoteRow(r.quoteId);
    expect(quote.bundleDiscountPence).toBeGreaterThan(0);
    expect(quote.bundlePolicyId).not.toBeNull();
  });

  it("two handlers deciding at once", async () => {
    const a = await handler();
    const other = await makeStaff({ roles: ["claims_handler"], staffCode: "H-007" });
    const b = (await resolveActor(db(), other.userId, { twoFactorVerifiedAt: new Date() }))!;
    const r = await savedReferral({ product: "car" });
    const results = await Promise.all([approve(a, r.itemId, 0), decline(b, r.itemId)]);
    expect(results.filter((x) => x.ok)).toHaveLength(1);
    expect(results.find((x) => !x.ok)).toMatchObject({ error: { message: REFERRAL_DECIDED } });
    const handled = (await decisionsOf(r.itemId)).filter((d) => d.decidedBy !== null);
    expect(handled).toHaveLength(1);
  });

  it("replays answer once", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    const key = randomUUID();
    const first = await approve(actor, r.itemId, 5, key);
    const second = await approve(actor, r.itemId, 5, key);
    expect(second).toEqual(first);
    expect((await decisionsOf(r.itemId)).filter((d) => d.decidedBy !== null)).toHaveLength(1);
  });

  it("deciding your own referral is refused", async () => {
    const owner = await makeCustomer();
    const actor = await handler(["admin"], owner.userId);
    const r = await savedReferral({ product: "car" }, { customerId: owner.id });
    expect(await codeOf(approve(actor, r.itemId, 0))).toBe("CONFLICT_OF_INTEREST");
    expect((await itemOf(r.itemId)).outcome).toBe("referred");
  });

  it("a not-fresh session is refused", async () => {
    const member = await makeStaff({ roles: ["claims_handler"] });
    const stale = (await resolveActor(db(), member.userId, {
      twoFactorVerifiedAt: new Date(Date.now() - 3 * 3_600_000),
    }))!;
    const r = await savedReferral({ product: "car" });
    expect(await approve(stale, r.itemId, 0)).toMatchObject({
      ok: false,
      error: { message: NOT_FRESH },
    });
    expect((await itemOf(r.itemId)).outcome).toBe("referred");
  });

  it("a customer is refused", async () => {
    const customer = await makeCustomer();
    const actor = (await resolveActor(db(), customer.userId))!;
    const r = await savedReferral({ product: "car" });
    expect(await codeOf(approve(actor, r.itemId, 0))).toBe("FORBIDDEN");
  });

  it("loading 101 is refused", async () => {
    const actor = await handler();
    const r = await savedReferral({ product: "car" });
    expect(await approve(actor, r.itemId, 101)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fields: { loadingPercent: expect.any(String) } },
    });
  });
});
