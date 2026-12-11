import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { listMyQuotes } from "#/server/data/quotes";
import { closeDb, getDb } from "#/server/db/client";
import {
  auditLog,
  drivers,
  jobs,
  policies,
  policyChanges,
  quoteItemFactors,
  quoteItemOptions,
  quoteItems,
  quotes,
  ratingVersions,
  vehicles,
} from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { londonMidnight } from "#/server/policy-changes/cancel";
import { checkQuote } from "#/server/quote/purchase";
import {
  boughtBundle,
  boughtCarPolicy,
  boughtHomePolicy,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";

import { expireRenewal, offerRenewal, repriceRenewal } from "./offer";
import { renewalItemFor } from "#/server/data/renewal-rows";
import { makePolicy } from "#/test/factories";

// Offering a renewal 30 days out (6.3e, decisions 1, 4, 9 and 14). The bought policies run
// 2026-11-20 to 2027-11-19, so the renewal starts 2027-11-20, on the 2027 rates.

const OFFER_AT = new Date("2027-10-21T09:00:00Z");
const offer = (policyId: string, now = OFFER_AT) =>
  withTx(getDb(), (tx) => offerRenewal(tx, policyId, now));

async function renewalQuote(policyId: string) {
  const [row] = await getDb()
    .select({ quote: quotes, item: quoteItems })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(eq(quoteItems.renewalOfPolicyId, policyId));
  return row ?? null;
}

const carVersion = async (version: number) =>
  (
    await getDb()
      .select({ id: ratingVersions.id })
      .from(ratingVersions)
      .where(and(eq(ratingVersions.product, "car"), eq(ratingVersions.version, version)))
  )[0]!.id;

beforeAll(() => setUpPolicyWorld());
beforeEach(resetPolicyWorld);
afterAll(closeDb);

describe("offerRenewal", () => {
  it("writes next year's car as a renewal quote on the 2027 rates, with audit and the email", async () => {
    const { policy } = await boughtCarPolicy();

    const result = await offer(policy.id);

    expect(result).toMatchObject({ status: "offered" });
    const row = (await renewalQuote(policy.id))!;
    expect(row.quote).toMatchObject({
      status: "renewal_offered",
      paymentPlan: "annual",
      customerId: policy.customerId,
      validUntil: londonMidnight("2027-11-20"),
    });
    expect(row.item).toMatchObject({
      product: "car",
      startDate: "2027-11-20",
      ratingVersionId: await carVersion(2),
      voluntaryExcessPence: policy.voluntaryExcessPence,
    });
    const [oldVehicle] = await getDb()
      .select()
      .from(vehicles)
      .where(eq(vehicles.quoteItemId, policy.quoteItemId));
    const [newVehicle] = await getDb()
      .select()
      .from(vehicles)
      .where(eq(vehicles.quoteItemId, row.item.id));
    expect(newVehicle!.registration).toBe(oldVehicle!.registration);
    expect(newVehicle!.annualMileage).toBe(oldVehicle!.annualMileage);
    const mains = async (itemId: string) =>
      (await getDb().select().from(drivers).where(eq(drivers.quoteItemId, itemId))).find(
        (d) => d.isMain,
      )!;
    expect((await mains(row.item.id)).noClaimsYears).toBe(
      (await mains(policy.quoteItemId)).noClaimsYears + 1,
    );
    expect(
      await getDb()
        .select()
        .from(quoteItemOptions)
        .where(eq(quoteItemOptions.quoteItemId, row.item.id)),
    ).toHaveLength(3);
    expect(
      (
        await getDb()
          .select()
          .from(quoteItemFactors)
          .where(eq(quoteItemFactors.quoteItemId, row.item.id))
      ).length,
    ).toBeGreaterThan(0);
    const [audited] = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "policy.renewal_offered"), eq(auditLog.entityId, policy.id)));
    expect(audited!.changes).toMatchObject({
      renewalQuoteReference: row.quote.reference,
      ratingVersion: 2,
    });
    const emails = await getDb().select().from(jobs).where(eq(jobs.type, "email.send"));
    expect(emails.map((j) => (j.payload as { template: string }).template)).toContain(
      "renewal_offered",
    );
    // The old policy's own rows are untouched
    expect((await getDb().select().from(policies).where(eq(policies.id, policy.id)))[0]).toEqual(
      policy,
    );
  });

  it("a renewal quote copies the renewed policy's acquisition (6.14)", async () => {
    const { policy } = await boughtCarPolicy();
    await getDb()
      .update(quotes)
      .set({
        acquisitionChannel: "affiliate",
        acquisitionPlatform: "awin",
        acquisitionCampaign: "cashback-car",
      })
      .where(eq(quotes.id, policy.quoteId));
    await offer(policy.id);
    expect((await renewalQuote(policy.id))!.quote).toMatchObject({
      acquisitionChannel: "affiliate",
      acquisitionPlatform: "awin",
      acquisitionCampaign: "cashback-car",
    });
  });

  it("doesn't offer twice", async () => {
    const { policy } = await boughtCarPolicy();
    await offer(policy.id);
    expect(await offer(policy.id)).toEqual({ status: "skipped", why: "already_offered" });
  });

  it("waits until 30 days out", async () => {
    const { policy } = await boughtCarPolicy();
    expect(await offer(policy.id, new Date("2027-10-20T09:00:00Z"))).toEqual({
      status: "skipped",
      why: "not_due",
    });
  });

  it("skips a policy with a scheduled cancellation, and a lapsed one", async () => {
    const { policy } = await boughtCarPolicy();
    await getDb()
      .insert(policyChanges)
      .values({
        policyId: policy.id,
        customerId: policy.customerId,
        kind: "cancellation",
        request: { kind: "cancellation", reason: "other", endsOn: "2027-11-01" },
        fromVersion: 1,
        oldAnnualPence: policy.annualPremiumPence,
        newAnnualPence: policy.annualPremiumPence,
        priceBeforePence: 0,
        priceAfterPence: 0,
        outcome: "quoted",
        settlement: "none",
        amountPence: 0,
        status: "scheduled",
      });
    expect(await offer(policy.id)).toEqual({ status: "skipped", why: "cancellation_scheduled" });

    const lapsed = (await boughtCarPolicy({ plan: "monthly" })).policy;
    await getDb()
      .update(policies)
      .set({ status: "lapsed", lapsedAt: OFFER_AT })
      .where(eq(policies.id, lapsed.id));
    expect(await offer(lapsed.id)).toEqual({ status: "skipped", why: "not_active" });
  });

  it("skips a home that next year's rates can't price (bought on home v1, no occupation)", async () => {
    const { policy } = await boughtHomePolicy({ rating: "v1" });
    expect(await offer(policy.id)).toEqual({ status: "skipped", why: "not_quoted" });
    expect(await renewalQuote(policy.id)).toBeNull();
  });

  describe("the multi-policy saving (Damion's manual check, 30 Nov 2026)", () => {
    /** A home whose saving was earned by a car that ends before the home renews */
    async function homeWithCar(carAutoRenew: boolean) {
      const { policy: home } = await boughtHomePolicy();
      const car = await makePolicy({
        customerId: home.customerId,
        product: "car",
        startsOn: "2026-11-15",
        endsOn: "2027-11-14",
        autoRenew: carAutoRenew,
      });
      return { home, car };
    }

    it("is kept while the car that earned it renews too, though it ends first", async () => {
      const { home, car } = await homeWithCar(true);
      await offer(home.id);
      const row = (await renewalQuote(home.id))!;
      expect(row.quote.bundlePolicyId).toBe(car.id);
      expect(row.quote.bundleDiscountPence).toBeGreaterThan(0);
    });

    it("goes when that car won't renew and ends first", async () => {
      const { home } = await homeWithCar(false);
      await offer(home.id);
      const row = (await renewalQuote(home.id))!;
      expect(row.quote.bundlePolicyId).toBeNull();
      expect(row.quote.bundleDiscountPence).toBe(0);
    });
  });

  it("renews a bundle as one quote with its saving", async () => {
    const { car, home } = await boughtBundle("annual");
    await offer(car.id);
    const carRow = (await renewalQuote(car.id))!;
    const homeRow = (await renewalQuote(home.id))!;
    expect(homeRow.quote.id).toBe(carRow.quote.id);
    expect(carRow.quote.bundleDiscountPence).toBeGreaterThan(0);
    expect(await offer(home.id)).toEqual({ status: "skipped", why: "already_offered" });
  });

  it("leaves an opted-out bundled car off the home's renewal, with no saving", async () => {
    const { car, home } = await boughtBundle("annual");
    await getDb().update(policies).set({ autoRenew: false }).where(eq(policies.id, car.id));
    await offer(car.id);
    await offer(home.id);
    const carRow = (await renewalQuote(car.id))!;
    const homeRow = (await renewalQuote(home.id))!;
    expect(homeRow.quote.id).not.toBe(carRow.quote.id);
    expect(homeRow.quote.bundleDiscountPence).toBe(0);
    expect(homeRow.quote.bundlePolicyId).toBeNull();
  });
});

describe("repriceRenewal", () => {
  it("takes a new mileage into the renewal only", async () => {
    const { policy } = await boughtCarPolicy();
    await offer(policy.id);
    const before = (await renewalQuote(policy.id))!;

    await withTx(getDb(), (tx) =>
      repriceRenewal(tx, policy.id, OFFER_AT, { annualMileage: 2_000 }),
    );

    const after = (await renewalQuote(policy.id))!;
    const [renewed] = await getDb()
      .select()
      .from(vehicles)
      .where(eq(vehicles.quoteItemId, after.item.id));
    const [current] = await getDb()
      .select()
      .from(vehicles)
      .where(eq(vehicles.quoteItemId, policy.quoteItemId));
    expect(renewed!.annualMileage).toBe(2_000);
    expect(current!.annualMileage).not.toBe(2_000);
    expect(after.quote.totalPence).toBeLessThan(before.quote.totalPence);
    // No second offer email for a re-price
    const emails = await getDb().select().from(jobs).where(eq(jobs.type, "email.send"));
    expect(
      emails.filter((j) => (j.payload as { template: string }).template === "renewal_offered"),
    ).toHaveLength(1);
  });

  it("re-prices an offer whatever today's date, never dropping it (the E2E's asOf test)", async () => {
    const { policy } = await boughtCarPolicy();
    await offer(policy.id);
    // Saved on a day before the offer window (a test day's offer, saved on the real date)
    await withTx(getDb(), (tx) =>
      repriceRenewal(tx, policy.id, new Date("2026-12-01T09:00:00Z"), { annualMileage: 2_000 }),
    );
    const after = await renewalQuote(policy.id);
    expect(after?.quote.status).toBe("renewal_offered");
    const [renewed] = await getDb()
      .select()
      .from(vehicles)
      .where(eq(vehicles.quoteItemId, after!.item.id));
    expect(renewed!.annualMileage).toBe(2_000);
  });

  it("keeps the renewal mileage when re-priced after a change to the policy", async () => {
    const { policy } = await boughtCarPolicy();
    await offer(policy.id);
    await withTx(getDb(), (tx) =>
      repriceRenewal(tx, policy.id, OFFER_AT, { annualMileage: 2_000 }),
    );
    await withTx(getDb(), (tx) => repriceRenewal(tx, policy.id, OFFER_AT));
    const after = (await renewalQuote(policy.id))!;
    const [renewed] = await getDb()
      .select()
      .from(vehicles)
      .where(eq(vehicles.quoteItemId, after.item.id));
    expect(renewed!.annualMileage).toBe(2_000);
  });
});

describe("expireRenewal", () => {
  it("drops a renewal for a cancellation, so it can be offered again", async () => {
    const { policy } = await boughtCarPolicy();
    await offer(policy.id);
    const { quote } = (await renewalQuote(policy.id))!;
    await withTx(getDb(), (tx) => expireRenewal(tx, quote.id, "cancelled", OFFER_AT));
    expect(await renewalQuote(policy.id)).toBeNull();
    expect(await offer(policy.id)).toMatchObject({ status: "offered" });
  });

  it("keeps an unpaid one as expired, with renewal_lapsed", async () => {
    const { policy } = await boughtCarPolicy();
    await offer(policy.id);
    const { quote } = (await renewalQuote(policy.id))!;
    await withTx(getDb(), (tx) => expireRenewal(tx, quote.id, "unpaid", OFFER_AT));
    expect((await renewalQuote(policy.id))!.quote.status).toBe("expired");
    const [lapsed] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "policy.renewal_lapsed"));
    expect(lapsed!.changes).toEqual({ why: "unpaid" });
    expect(await withTx(getDb(), (tx) => renewalItemFor(tx, policy.id))).toMatchObject({
      quoteStatus: "expired",
    });
  });
});

describe("a renewal quote stays out of the quote journey (Review Focus 3)", () => {
  it("isn't listed as a saved quote, even once expired, and can't be bought as a quote", async () => {
    const { actor, policy } = await boughtCarPolicy();
    await offer(policy.id);
    const { quote } = (await renewalQuote(policy.id))!;
    const listed = async () => (await listMyQuotes(actor, {})).map((q) => q.quoteId);
    expect(await listed()).not.toContain(quote.id);
    await withTx(getDb(), (tx) => expireRenewal(tx, quote.id, "unpaid", OFFER_AT));
    expect(await listed()).not.toContain(quote.id);
    const checked = await withTx(getDb(), (tx) =>
      checkQuote(tx, {
        userId: actor.userId,
        customerId: actor.customerId!,
        quoteId: quote.id,
        now: OFFER_AT,
      }),
    );
    expect(checked.ok).toBe(false);
  });
});
