import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { completeHomeJourney, completeJourney } from "#/features/quote/journey-fixtures";
import type { Journey } from "#/features/quote/journey-store";
import { monthlyPayment } from "#/features/rating/money";
import { resolveActor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { customers, policies, quotes } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { saveBundleQuoteFor, saveCarQuoteFor, saveHomeQuoteFor } from "#/server/quote/save";
import { CATALOGUE_SOURCES } from "#/server/reference/catalogue/index";
import { RATING_SOURCES } from "#/server/reference/rating/index";
import { getOwnerDb, REFERENCE_TABLES, truncateAll, truncateExcept } from "#/test/db";
import { makeCustomer, makeStaff, makeUser } from "#/test/factories";
import { buy } from "#/test/bought-policy";
import { makePurchase } from "#/test/purchase";
import { env } from "#/test/auth";
import { savedQuote, savedReferral } from "#/test/referred-quote";

import {
  clearReferenceCaches,
  getActiveRatingTables,
  getCatalogue,
  upsertReferenceData,
} from "./reference";
import { getMyCustomerName, getPurchase, getQuoteForPayment, listMyQuotes } from "./quotes";
import { staffDecideReferral } from "./referrals";

// Without the 2027 rates (6.3e): a test here deploys its own car v2 in force today
const RATING_SOURCES_2026 = RATING_SOURCES.filter((s) => s.effectiveFrom < "2027-01-01");

// The owner-only reads behind Confirm and pay, You're covered and Your saved quotes (5.6,
// decisions 6, 9 and 10): each filters by the signed-in customer, and a quote that isn't theirs is
// NOT_FOUND. Quotes are saved through saveCarQuoteFor, the way the gate saves them.

const DAY = 24 * 60 * 60 * 1000;
// The fixture's dates hold on 11 Nov 2026; the saved quote's validity runs from this
const SAVED_AT = new Date("2026-11-11T12:00:00Z");
// The reads compare validity with the clock, so it's held inside the 30 days the saved quotes are
// valid for. Unpinned, they all read as expired from 11 Dec 2026, 12:00 UTC. Only Date is faked:
// timers and the database client run as normal.
const READ_AT = new Date("2026-11-20T12:00:00Z");

async function golf(): Promise<Journey> {
  const journey = completeJourney();
  const row = (await getCatalogue(getDb())).find(
    (r) => r.make === "Volkswagen" && r.model === "Golf" && r.year === 2021,
  )!;
  journey.vehicle = { ...journey.vehicle!, variant: row.variant, catalogueVariantId: row.id };
  return journey;
}

async function signedUp() {
  const user = await makeUser();
  const customer = await makeCustomer({ userId: user.id });
  const actor = (await resolveActor(getDb(), user.id))!;
  return { customer, actor, email: user.email };
}

async function saveFor(userId: string, journey?: Journey, now = SAVED_AT) {
  const result = await withTx(getDb(), async (tx) =>
    saveCarQuoteFor(tx, userId, { journey: journey ?? (await golf()), now }),
  );
  if (result.status !== "saved") throw new Error(`not saved: ${result.status}`);
  return result;
}

/** A customer made by the first save, with a quote and an actor that knows its customer row */
async function customerWithQuote(journey?: Journey) {
  // The first save makes the customer row (decision 4), so only the user exists before it
  const user = await makeUser();
  const saved = await saveFor(user.id, journey);
  const actor = (await resolveActor(getDb(), user.id))!;
  return { actor, saved, userId: user.id };
}

async function codeOf(call: () => Promise<unknown>): Promise<string | null> {
  try {
    await call();
    return null;
  } catch (error) {
    if (error instanceof AuthzError) return error.code;
    throw error;
  }
}

beforeAll(async () => {
  await truncateAll();
  clearReferenceCaches();
  await upsertReferenceData(getOwnerDb(), {
    rating: structuredClone(RATING_SOURCES_2026),
    catalogue: structuredClone(CATALOGUE_SOURCES),
  });
});
beforeEach(async () => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READ_AT);
  await truncateExcept(REFERENCE_TABLES);
  clearReferenceCaches();
});
afterAll(async () => {
  vi.useRealTimers();
  await closeDb();
});

describe("listMyQuotes", () => {
  it("lists only the signed-in customer's quotes, newest first", async () => {
    const a = await customerWithQuote();
    const b = await customerWithQuote();
    // A minute later, so the order is by time (quotes saved at one instant tie)
    const second = await saveFor(a.userId, undefined, new Date(SAVED_AT.getTime() + 60_000));
    const mine = await listMyQuotes(a.actor, {});
    expect(mine.map((q) => q.quoteId)).toEqual([second.quoteId, a.saved.quoteId]);
    expect((await listMyQuotes(b.actor, {})).map((q) => q.quoteId)).toEqual([b.saved.quoteId]);
  });

  it("gives the card its car, cover, totals and postcode", async () => {
    const { actor, saved } = await customerWithQuote();
    const [card] = await listMyQuotes(actor, {});
    const [row] = await getDb().select().from(quotes).where(eq(quotes.id, saved.quoteId));
    const rate = (await getActiveRatingTables("car")).parameters.monthly_credit_charge_rate!;
    expect(card).toMatchObject({
      quoteId: saved.quoteId,
      reference: saved.reference,
      state: "ready",
      items: [
        expect.objectContaining({
          product: "car",
          car: expect.objectContaining({ make: "Volkswagen", model: "Golf" }),
          home: null,
          coverLevel: "comprehensive",
        }),
      ],
      annualTotalPence: row!.totalPence,
      monthlyPaymentPence: monthlyPayment(row!.totalPence, rate),
      policyReferences: [],
      postcode: "E8 3RL",
    });
  });

  it("shows each state from the status and the date", async () => {
    const { actor, saved } = await customerWithQuote();
    const setQuote = (values: Partial<typeof quotes.$inferInsert>) =>
      getDb().update(quotes).set(values).where(eq(quotes.id, saved.quoteId));
    const stateNow = async () => (await listMyQuotes(actor, {}))[0]?.state;

    expect(await stateNow()).toBe("ready");
    await setQuote({ status: "referred" });
    expect(await stateNow()).toBe("review");
    // A referral still waiting stays under review past its validity (6.11, decision 14)
    await setQuote({ validUntil: new Date(Date.now() - DAY) });
    expect(await stateNow()).toBe("review");
    // A lapsed validity wins over priced
    await setQuote({ status: "priced" });
    expect(await stateNow()).toBe("expired");
    // Accepted is bought even after its validity has gone
    const now = new Date();
    await setQuote({
      status: "accepted",
      paymentPlan: "annual",
      detailsConfirmedAt: now,
      coverAcknowledgedAt: now,
    });
    expect(await stateNow()).toBe("bought");
  });

  it("leaves a declined quote out and gives staff an empty list", async () => {
    const { actor, saved } = await customerWithQuote();
    await getDb().update(quotes).set({ status: "declined" }).where(eq(quotes.id, saved.quoteId));
    expect(await listMyQuotes(actor, {})).toEqual([]);
    const staff = await makeStaff({ roles: ["claims_handler"] });
    const staffActor = (await resolveActor(getDb(), staff.userId, {
      twoFactorVerifiedAt: new Date(),
    }))!;
    expect(await listMyQuotes(staffActor, {})).toEqual([]);
  });

  it("shows the bought quote's policy reference", async () => {
    const { actor, customer } = await signedUp();
    const { policy } = await makePurchase({
      customerId: customer.id,
      ratingVersionId: (await getActiveRatingTables("car")).id,
    });
    const [card] = await listMyQuotes(actor, {});
    expect(card).toMatchObject({ state: "bought", policyReferences: [policy.reference] });
  });
});

/** A customer with a saved car + home bundle, saved as the gate saves it (5.7b) */
async function customerWithBundle() {
  const user = await makeUser();
  const home = completeHomeJourney();
  home.homeAbout = {
    firstName: "Alex",
    lastName: "Morgan",
    dateOfBirth: "1991-05-12",
    status: "employed",
    occupation: "plumber",
  };
  const saved = await withTx(getDb(), async (tx) =>
    saveBundleQuoteFor(tx, user.id, { car: await golf(), home, now: SAVED_AT }),
  );
  if (saved.status !== "saved") throw new Error(`not saved: ${saved.status}`);
  const actor = (await resolveActor(getDb(), user.id))!;
  return { actor, saved, userId: user.id };
}

// Before getQuoteForPayment's tests: one activates a car v2 with another monthly rate, and a
// bundle refuses versions whose rates differ
describe("a bundle's reads (5.7b)", () => {
  it("gives Confirm and pay both items, car first, and the saving", async () => {
    const { actor, saved } = await customerWithBundle();
    const summary = await getQuoteForPayment(actor, { quoteId: saved.quoteId });
    const [row] = await getDb().select().from(quotes).where(eq(quotes.id, saved.quoteId));
    expect(summary.items.map((i) => i.product)).toEqual(["car", "home"]);
    expect(summary.items[1]!.home).toMatchObject({ addressLine1: "18 Albion Road" });
    expect(summary.bundleSavingPence).toBe(row!.bundleDiscountPence);
    expect(summary.bundleSavingPence).toBeGreaterThan(0);
  });

  it("lists a bundle as one card with both items", async () => {
    const { actor, saved } = await customerWithBundle();
    const cards = await listMyQuotes(actor, {});
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      quoteId: saved.quoteId,
      state: "ready",
      policyReferences: [],
    });
    expect(cards[0]!.items.map((i) => i.product)).toEqual(["car", "home"]);
  });
});

describe("My quotes and cover already held (6.1c, decisions 6, 7 and 9)", () => {
  // buy() queues the purchase email, which reads the auth env
  beforeAll(() => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  });
  afterAll(() => vi.unstubAllEnvs());

  function sameHome() {
    const home = completeHomeJourney();
    home.homeAbout = {
      firstName: "Alex",
      lastName: "Morgan",
      dateOfBirth: "1991-05-12",
      status: "employed",
      occupation: "plumber",
    };
    return home;
  }
  async function saveBundle(userId: string, now = SAVED_AT) {
    const saved = await withTx(getDb(), async (tx) =>
      saveBundleQuoteFor(tx, userId, { car: await golf(), home: sameHome(), now }),
    );
    if (saved.status !== "saved") throw new Error(`not saved: ${saved.status}`);
    return saved;
  }

  it("an older copy of a bought bundle is covered", async () => {
    const user = await makeUser();
    const older = await saveBundle(user.id);
    const bought = await saveBundle(user.id, new Date(SAVED_AT.getTime() + 60_000));
    const actor = (await resolveActor(getDb(), user.id))!;
    await buy(actor, bought.quoteId);
    const [car] = await getDb()
      .select({ reference: policies.reference })
      .from(policies)
      .where(and(eq(policies.quoteId, bought.quoteId), eq(policies.product, "car")));
    const [home] = await getDb()
      .select({ reference: policies.reference })
      .from(policies)
      .where(and(eq(policies.quoteId, bought.quoteId), eq(policies.product, "home")));

    const cards = await listMyQuotes(actor, {});
    expect(cards.map((c) => [c.quoteId, c.state])).toEqual([
      [older.quoteId, "covered"],
      [bought.quoteId, "bought"],
    ]);
    // Both halves are held, so both policies are named, car first (preview check)
    expect(cards[0]!.covered).toEqual({ policyReferences: [car!.reference, home!.reference] });
    expect(cards[1]!.covered).toBeNull();
  });

  it("cards carry saved and valid days", async () => {
    const { actor, saved } = await customerWithQuote();
    const [card] = await listMyQuotes(actor, {});
    expect(card).toMatchObject({
      quoteId: saved.quoteId,
      savedOn: "2026-11-11",
      validUntilOn: "2026-12-11",
      covered: null,
    });
    await buy(actor, saved.quoteId);
    const [bought] = await listMyQuotes(actor, {});
    expect(bought).toMatchObject({ state: "bought", savedOn: "2026-11-11", validUntilOn: null });
  });

  it("bought quotes come last", async () => {
    const user = await makeUser();
    const home = await withTx(getDb(), (tx) =>
      saveHomeQuoteFor(tx, user.id, { journey: sameHome(), now: SAVED_AT }),
    );
    if (home.status !== "saved") throw new Error("home not saved");
    const car = await saveFor(user.id, undefined, new Date(SAVED_AT.getTime() + 60_000));
    const actor = (await resolveActor(getDb(), user.id))!;
    await buy(actor, car.quoteId);
    const cards = await listMyQuotes(actor, {});
    expect(cards.map((c) => [c.quoteId, c.state])).toEqual([
      [home.quoteId, "ready"],
      [car.quoteId, "bought"],
    ]);
  });
});

describe("getQuoteForPayment", () => {
  it("gives the payer's quote with the monthly payment from the quote's rate", async () => {
    const { actor, saved } = await customerWithQuote();
    const summary = await getQuoteForPayment(actor, { quoteId: saved.quoteId });
    const [row] = await getDb().select().from(quotes).where(eq(quotes.id, saved.quoteId));
    const rate = (await getActiveRatingTables("car")).parameters.monthly_credit_charge_rate!;
    expect(summary).toMatchObject({
      quoteId: saved.quoteId,
      reference: saved.reference,
      status: "priced",
      expired: false,
      policyholder: { firstName: "Alex", lastName: "Morgan" },
      items: [
        expect.objectContaining({
          product: "car",
          car: expect.objectContaining({ make: "Volkswagen", model: "Golf" }),
          home: null,
          coverLevel: "comprehensive",
          voluntaryExcessPence: 0,
          addons: [],
        }),
      ],
      bundleSavingPence: 0,
      annualTotalPence: row!.totalPence,
      monthlyPaymentPence: monthlyPayment(row!.totalPence, rate),
      startDate: "2026-11-12",
    });
    expect(summary.items[0]!.compulsoryExcessPence).toBeGreaterThan(0);
  });

  it("marks a lapsed quote expired", async () => {
    const { actor, saved } = await customerWithQuote();
    await getDb()
      .update(quotes)
      .set({ validUntil: new Date(Date.now() - DAY) })
      .where(eq(quotes.id, saved.quoteId));
    expect(await getQuoteForPayment(actor, { quoteId: saved.quoteId })).toMatchObject({
      expired: true,
    });
  });

  it("lists the selected add-ons", async () => {
    const journey = await golf();
    journey.cover = { coverLevel: "plus", voluntaryExcessPence: 25_000, addons: ["breakdown_uk"] };
    const { actor, saved } = await customerWithQuote(journey);
    expect((await getQuoteForPayment(actor, { quoteId: saved.quoteId })).items[0]).toMatchObject({
      coverLevel: "plus",
      voluntaryExcessPence: 25_000,
      addons: ["breakdown_uk"],
    });
  });

  it("keeps the monthly payment from the version that priced the quote", async () => {
    const { actor, saved } = await customerWithQuote();
    const v1 = await getActiveRatingTables("car");
    const [row] = await getDb().select().from(quotes).where(eq(quotes.id, saved.quoteId));

    // Car v2 with a different credit charge, activated by the deploy
    const carV1 = RATING_SOURCES.find((s) => s.product === "car")!;
    const v2Rate = v1.parameters.monthly_credit_charge_rate! + 0.25;
    const v2 = {
      ...structuredClone(carV1),
      version: 2,
      effectiveFrom: "2026-11-12",
      notes: "test v2",
      parameters: { ...carV1.parameters, monthly_credit_charge_rate: v2Rate },
    };
    clearReferenceCaches();
    await upsertReferenceData(getOwnerDb(), {
      rating: [...structuredClone(RATING_SOURCES_2026), v2],
      catalogue: structuredClone(CATALOGUE_SOURCES),
    });
    const active = await getActiveRatingTables("car");
    expect(active.id).not.toBe(v1.id);
    expect(active.parameters.monthly_credit_charge_rate!).toBe(v2Rate);

    const expected = monthlyPayment(row!.totalPence, v1.parameters.monthly_credit_charge_rate!);
    expect(monthlyPayment(row!.totalPence, v2Rate)).not.toBe(expected);
    expect((await getQuoteForPayment(actor, { quoteId: saved.quoteId })).monthlyPaymentPence).toBe(
      expected,
    );
    expect((await listMyQuotes(actor, {}))[0]!.monthlyPaymentPence).toBe(expected);
  });

  it("hides someone else's quote as not found", async () => {
    const a = await customerWithQuote();
    const b = await customerWithQuote();
    expect(await codeOf(() => getQuoteForPayment(b.actor, { quoteId: a.saved.quoteId }))).toBe(
      "NOT_FOUND",
    );
    expect(await codeOf(() => getQuoteForPayment(a.actor, { quoteId: randomUUID() }))).toBe(
      "NOT_FOUND",
    );
    expect(await codeOf(() => getQuoteForPayment(a.actor, { quoteId: "nope" }))).toBe("NOT_FOUND");
  });
});

describe("getPurchase", () => {
  it("gives an annual purchase with its card, policy and car", async () => {
    const { actor, customer, email } = await signedUp();
    const ratingVersionId = (await getActiveRatingTables("car")).id;
    const { quote, policy } = await makePurchase({
      customerId: customer.id,
      ratingVersionId,
    });
    const purchase = await getPurchase(actor, { quoteId: quote.id });
    expect(purchase).toEqual({
      firstName: "Alex",
      email,
      plan: "annual",
      card: { brand: "visa", last4: "4242" },
      firstPaymentPence: quote.totalPence,
      monthlyPaymentPence: null,
      policies: [
        {
          reference: policy.reference,
          product: "car",
          coverLevel: "comprehensive",
          startsOn: "2026-12-01",
          endsOn: "2027-11-30",
          compulsoryExcessPence: 25_000,
          voluntaryExcessPence: 0,
          car: {
            make: "Volkswagen",
            model: "Golf",
            variant: "1.5 TSI Life",
            registration: "AB19 CDE",
          },
          home: null,
        },
      ],
    });
  });

  it("gives a monthly purchase its first payment and the instalment", async () => {
    const { actor, customer } = await signedUp();
    const { quote } = await makePurchase({
      customerId: customer.id,
      ratingVersionId: (await getActiveRatingTables("car")).id,
      plan: "monthly",
    });
    expect(await getPurchase(actor, { quoteId: quote.id })).toMatchObject({
      plan: "monthly",
      firstPaymentPence: 5_000,
      monthlyPaymentPence: 5_000,
    });
  });

  it("refuses a quote that isn't bought, and someone else's purchase", async () => {
    const a = await customerWithQuote();
    expect(await codeOf(() => getPurchase(a.actor, { quoteId: a.saved.quoteId }))).toBe(
      "NOT_FOUND",
    );
    const { actor: other } = await signedUp();
    const owner = await signedUp();
    const { quote } = await makePurchase({
      customerId: owner.customer.id,
      ratingVersionId: (await getActiveRatingTables("car")).id,
    });
    expect(await codeOf(() => getPurchase(other, { quoteId: quote.id }))).toBe("NOT_FOUND");
  });
});

describe("getMyCustomerName", () => {
  it("is the signed-in customer's own first and last name", async () => {
    const a = await signedUp();
    await signedUp();
    expect(await getMyCustomerName(a.actor, {})).toEqual({ firstName: "Alex", lastName: "Taylor" });
  });

  it("is null for a user with no customer row yet", async () => {
    const actor = (await resolveActor(getDb(), (await makeUser()).id))!;
    expect(await getMyCustomerName(actor, {})).toBeNull();
  });
});

describe("a home quote (5.7, decision 11)", () => {
  async function homeQuote() {
    const user = await makeUser();
    const saved = await withTx(getDb(), (tx) =>
      saveHomeQuoteFor(tx, user.id, { journey: completeHomeJourney(), now: SAVED_AT }),
    );
    if (saved.status !== "saved") throw new Error(`not saved: ${saved.status}`);
    const actor = (await resolveActor(getDb(), user.id))!;
    return { actor, saved, userId: user.id };
  }

  const home = {
    addressLine1: "18 Albion Road",
    town: "Hackney",
    postcode: "E8 3RL",
    propertyType: "terraced",
    bedrooms: 3,
  };

  it("lists a home card with its property and no car", async () => {
    const { actor } = await homeQuote();
    const [card] = await listMyQuotes(actor, {});
    expect(card).toMatchObject({ state: "ready" });
    expect(card!.items).toEqual([expect.objectContaining({ product: "home", car: null, home })]);
  });

  it("still lists a car card with its car and no home", async () => {
    const { actor } = await customerWithQuote();
    const [card] = await listMyQuotes(actor, {});
    expect(card!.items[0]!.car).toMatchObject({ make: "Volkswagen", model: "Golf" });
    expect(card!.items[0]!.home).toBeNull();
  });

  it("gives Confirm and pay the property", async () => {
    const { actor, saved } = await homeQuote();
    const summary = await getQuoteForPayment(actor, { quoteId: saved.quoteId });
    expect(summary).toMatchObject({ policyholder: { firstName: "Priya" } });
    expect(summary.items).toEqual([expect.objectContaining({ product: "home", car: null, home })]);
  });
});

describe("a decided referral on the saved quotes (6.11, decision 14)", () => {
  const ctx = { headers: new Headers() };
  beforeEach(() => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  });

  async function staffActor() {
    const member = await makeStaff({ roles: ["claims_handler"] });
    return (await resolveActor(getDb(), member.userId, { twoFactorVerifiedAt: new Date() }))!;
  }
  async function ownerOf(customerId: string) {
    const [row] = await getDb().select().from(customers).where(eq(customers.id, customerId));
    return (await resolveActor(getDb(), row!.userId))!;
  }
  const decide = (
    actor: Awaited<ReturnType<typeof staffActor>>,
    quoteItemId: string,
    decision: "approve" | "decline",
  ) =>
    staffDecideReferral(
      actor,
      {
        input:
          decision === "approve"
            ? { decision, quoteItemId, loadingPercent: 0 }
            : { decision, quoteItemId, reasonCode: "high_rebuild_cost" },
        idempotencyKey: randomUUID(),
      },
      ctx,
    );

  it("a waiting referral never shows expired", async () => {
    const r = await savedReferral({ product: "car" }, { now: new Date(Date.now() - 40 * DAY) });
    const [card] = await listMyQuotes(await ownerOf(r.customerId), {});
    expect(card).toMatchObject({ quoteId: r.quoteId, state: "review", history: null });
  });

  it("a handler-declined quote is listed as declined with its reason and history", async () => {
    // reviewedOn is stamped by Postgres's clock, which the pinned Date can't reach
    vi.useRealTimers();
    const r = await savedReferral({ product: "home" });
    await decide(await staffActor(), r.itemId, "decline");
    const [card] = await listMyQuotes(await ownerOf(r.customerId), {});
    expect(card).toMatchObject({
      quoteId: r.quoteId,
      state: "declined",
      annualTotalPence: null,
      history: { referredOn: "2026-12-01", outcome: "declined" },
    });
    expect(card!.history!.reviewedOn).toBe(new Date().toISOString().slice(0, 10));
    expect(card!.items[0]!.declinedReason).toBe(
      "The rebuild cost is above what we can cover online",
    );
  });

  it("an approved referral is ready with its history", async () => {
    const r = await savedReferral({ product: "car" });
    await decide(await staffActor(), r.itemId, "approve");
    const [card] = await listMyQuotes(await ownerOf(r.customerId), {});
    expect(card).toMatchObject({
      state: "ready",
      history: { referredOn: "2026-12-01", outcome: "approved" },
    });
    expect(card!.annualTotalPence).toBeGreaterThan(0);
    expect(card!.items[0]!.declinedReason).toBeNull();
  });

  it("a bundle with one declined item is ready with the declined item's reason", async () => {
    const b = await savedQuote([{ product: "car" }, { product: "home" }]);
    const actor = await staffActor();
    await decide(actor, b.items.get("car")!, "approve");
    await decide(actor, b.items.get("home")!, "decline");
    const [card] = await listMyQuotes(await ownerOf(b.customerId), {});
    expect(card!.state).toBe("ready");
    const [quote] = await getDb().select().from(quotes).where(eq(quotes.id, b.quoteId));
    expect(card!.annualTotalPence).toBe(quote!.totalPence);
    expect(card!.items.map((i) => [i.product, i.declinedReason])).toEqual([
      ["car", null],
      ["home", "The rebuild cost is above what we can cover online"],
    ]);
    expect(card!.history).toMatchObject({ outcome: "approved" });
  });

  it("the pay page leaves a declined item out of a half-declined bundle", async () => {
    const b = await savedQuote([{ product: "car" }, { product: "home" }]);
    const actor = await staffActor();
    await decide(actor, b.items.get("car")!, "approve");
    await decide(actor, b.items.get("home")!, "decline");
    const pay = await getQuoteForPayment(await ownerOf(b.customerId), { quoteId: b.quoteId });
    expect(pay.items.map((i) => i.product)).toEqual(["car"]);
    const [quote] = await getDb().select().from(quotes).where(eq(quotes.id, b.quoteId));
    expect(pay.annualTotalPence).toBe(quote!.totalPence);
  });

  it("business quotes aren't listed", async () => {
    const r = await savedReferral({ product: "business" });
    await decide(await staffActor(), r.itemId, "approve");
    expect(await listMyQuotes(await ownerOf(r.customerId), {})).toEqual([]);
  });
});
