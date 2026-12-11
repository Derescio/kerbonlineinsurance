import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { policies } from "#/server/db/schema";
import {
  boughtBundle,
  boughtCarPolicy,
  boughtHomePolicy,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";
import { makeCustomer } from "#/test/factories";

import { heldCover, heldItems } from "./held-cover-rows";

// The loader behind 6.1c's held-cover rule: a customer's live car and home policies. The bought
// policies run from 20 Nov 2026 to 19 Nov 2027.

const TODAY = "2026-12-07";

beforeAll(async () => {
  await setUpPolicyWorld();
});
beforeEach(async () => {
  await resetPolicyWorld();
});
afterAll(async () => {
  await closeDb();
});

describe("heldItems", () => {
  it("reads the customer's live car and home", async () => {
    const { actor, car, home } = await boughtBundle("annual");
    const held = await heldItems(getDb(), actor.customerId!, TODAY);
    expect(held).toEqual(
      expect.arrayContaining([
        {
          policyReference: car.reference,
          facts: {
            product: "car",
            registration: "VW21 GQL",
            catalogueVariantId: null,
            make: "Volkswagen",
            model: "Golf",
            variant: "1.0 TSI Life 5dr",
            year: 2020,
          },
        },
        {
          policyReference: home.reference,
          facts: { product: "home", addressLine1: "18 Albion Road", postcode: "LS6 2AB" },
        },
      ]),
    );
    expect(held).toHaveLength(2);
  });

  it("only live policies count", async () => {
    const { actor, car, home } = await boughtBundle("annual");
    const { policy: other } = await boughtHomePolicy();
    await getDb()
      .update(policies)
      .set({ status: "cancelled", cancelledAt: new Date() })
      .where(eq(policies.id, car.id));
    await getDb()
      .update(policies)
      .set({ status: "lapsed", lapsedAt: new Date() })
      .where(eq(policies.id, home.id));
    expect(await heldItems(getDb(), actor.customerId!, TODAY)).toEqual([]);

    // An active policy whose term ended yesterday
    expect(await heldItems(getDb(), other.customerId, "2027-11-20")).toEqual([]);
    expect(await heldItems(getDb(), other.customerId, "2027-11-19")).toHaveLength(1);
  });

  it("another customer's policy never counts", async () => {
    const { policy } = await boughtCarPolicy();
    const stranger = await makeCustomer();
    const [held] = await heldItems(getDb(), policy.customerId, TODAY);
    const [mine] = await heldCover(getDb(), policy.customerId, [held!.facts], TODAY, "purchase");
    expect(mine?.policyReference).toBe(policy.reference);
    const [theirs] = await heldCover(getDb(), stranger.id, [held!.facts], TODAY, "purchase");
    expect(theirs).toBeNull();
  });
});
