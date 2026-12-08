import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { completeHomeJourney } from "#/features/quote/journey-fixtures";
import type { Journey } from "#/features/quote/journey-store";
import { closeDb, getDb } from "#/server/db/client";
import { properties, quotes, vehicles } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import {
  BOUGHT_AT,
  boughtCarPolicy,
  buy,
  boughtHomePolicy,
  golfJourney,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";

import { saveBundleQuoteFor, saveCarQuoteFor, saveHomeQuoteFor } from "./save";

// Saving refuses cover the customer already holds (6.1c, decisions 1, 2 and 4). The bought car is
// the catalogue's 2021 Golf with no plate; the bought home is 18 Albion Road, moved to the home
// journey's postcode so the two can match.

const NOW = BOUGHT_AT;

const saveCar = (
  userId: string,
  journey: Journey,
  extra: { registrationConfirmed?: boolean; reuseQuoteId?: string } = {},
) => withTx(getDb(), (tx) => saveCarQuoteFor(tx, userId, { journey, now: NOW, ...extra }));

function withPlate(journey: Journey, registration: string): Journey {
  return { ...journey, vehicle: { ...journey.vehicle!, registration } };
}

/** The home journey with the held home's policyholder (Alex Morgan, car's main driver) */
function homeJourney(): Journey {
  const journey = completeHomeJourney();
  journey.homeAbout = {
    firstName: "Alex",
    lastName: "Morgan",
    dateOfBirth: "1991-05-12",
    status: "employed",
    occupation: "plumber",
  };
  return journey;
}

async function heldHome() {
  const bought = await boughtHomePolicy();
  await getDb()
    .update(properties)
    .set({ postcode: "E8 3RL" })
    .where(eq(properties.quoteItemId, bought.policy.quoteItemId));
  return bought;
}

const quoteCount = async () => (await getDb().select({ id: quotes.id }).from(quotes)).length;

beforeAll(async () => {
  await setUpPolicyWorld();
});
beforeEach(async () => {
  await resetPolicyWorld();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterAll(async () => {
  vi.restoreAllMocks();
  await closeDb();
});

describe("saving held cover", () => {
  it("a car held by plate gives held and writes nothing", async () => {
    const { actor, policy } = await boughtCarPolicy({
      journey: withPlate(await golfJourney(), "VW21 GQL"),
    });
    const before = await quoteCount();
    const result = await saveCar(actor.userId, withPlate(await golfJourney(), "vw21-gql"));
    expect(result).toEqual({ status: "held", product: "car", policyReference: policy.reference });
    expect(await quoteCount()).toBe(before);
  });

  it("a car held by model gives confirm_car", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const before = await quoteCount();
    const result = await saveCar(actor.userId, await golfJourney());
    expect(result).toEqual({
      status: "confirm_car",
      policyReference: policy.reference,
      car: "2021 Volkswagen Golf 1.0 TSI Life 5dr",
    });
    expect(await quoteCount()).toBe(before);
  });

  it("a confirmed plate saves; that plate again is held", async () => {
    const { actor } = await boughtCarPolicy();
    const confirmed = await saveCar(actor.userId, withPlate(await golfJourney(), "KR23PZX"), {
      registrationConfirmed: true,
    });
    expect(confirmed).toMatchObject({ status: "saved" });
    if (confirmed.status !== "saved") throw new Error("not saved");
    await buy(actor, confirmed.quoteId);
    const plates = await getDb().select({ registration: vehicles.registration }).from(vehicles);
    expect(plates.map((p) => p.registration)).toEqual(expect.arrayContaining(["KR23PZX", null]));

    // Now held by that plate
    expect(await saveCar(actor.userId, withPlate(await golfJourney(), "kr23 pzx"))).toMatchObject({
      status: "held",
    });
    expect(
      await saveCar(actor.userId, withPlate(await golfJourney(), "KR23 PZX"), {
        registrationConfirmed: true,
      }),
    ).toMatchObject({ status: "held" });

    // Unconfirmed, a plate against a held car without one still asks
    expect(await saveCar(actor.userId, withPlate(await golfJourney(), "AB12CDE"))).toMatchObject({
      status: "confirm_car",
    });
  });

  it("a home at the held address gives held", async () => {
    const { actor, policy } = await heldHome();
    const before = await quoteCount();
    const result = await withTx(getDb(), (tx) =>
      saveHomeQuoteFor(tx, actor.userId, { journey: homeJourney(), now: NOW }),
    );
    expect(result).toEqual({ status: "held", product: "home", policyReference: policy.reference });
    expect(await quoteCount()).toBe(before);
  });

  it("a bundle with the home held gives held for home", async () => {
    const { actor, policy } = await heldHome();
    const before = await quoteCount();
    const car = await golfJourney();
    const result = await withTx(getDb(), (tx) =>
      saveBundleQuoteFor(tx, actor.userId, { car, home: homeJourney(), now: NOW }),
    );
    expect(result).toEqual({ status: "held", product: "home", policyReference: policy.reference });
    expect(await quoteCount()).toBe(before);
  });

  it("a reused saved quote is still checked", async () => {
    const journey = withPlate(await golfJourney(), "VW21 GQL");
    const { actor, policy } = await boughtCarPolicy({ journey });
    const result = await saveCar(actor.userId, journey, { reuseQuoteId: policy.quoteId });
    expect(result).toEqual({ status: "held", product: "car", policyReference: policy.reference });
  });

  it("a reused quote with nothing held is returned, not saved again", async () => {
    const { actor } = await boughtHomePolicy();
    const journey = await golfJourney();
    const first = await saveCar(actor.userId, journey);
    expect(first).toMatchObject({ status: "saved" });
    if (first.status !== "saved") return;
    const before = await quoteCount();
    const again = await saveCar(actor.userId, journey, { reuseQuoteId: first.quoteId });
    expect(again).toEqual(first);
    expect(await quoteCount()).toBe(before);
  });

  it("a reused id that isn't a live quote for these answers saves a new one", async () => {
    const { actor } = await heldHome();
    const home = await withTx(getDb(), (tx) =>
      saveHomeQuoteFor(tx, actor.userId, { journey: homeJourney(), now: NOW }),
    );
    // Held, so nothing saved; use the bought home quote instead
    expect(home.status).toBe("held");
    const [bought] = await getDb().select({ id: quotes.id }).from(quotes);
    const before = await quoteCount();
    const car = await saveCar(actor.userId, await golfJourney(), { reuseQuoteId: bought!.id });
    expect(car).toMatchObject({ status: "saved" });
    if (car.status === "saved") expect(car.quoteId).not.toBe(bought!.id);
    expect(await quoteCount()).toBe(before + 1);
  });

  it("a malformed typed plate is ignored: not stored, and the car still asks", async () => {
    const { actor } = await boughtCarPolicy();
    const result = await saveCar(actor.userId, withPlate(await golfJourney(), "x!"), {
      registrationConfirmed: true,
    });
    expect(result).toMatchObject({ status: "confirm_car" });
  });
});
