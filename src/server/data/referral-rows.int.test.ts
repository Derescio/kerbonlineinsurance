import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { priceQuote } from "#/features/rating/price-quote";
import { closeDb, getDb } from "#/server/db/client";
import { quoteItemFactors, quoteItemOptions, quoteItems } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import { savedReferral } from "#/test/referred-quote";

import { itemRequest } from "./referral-rows";

// Rebuilding a saved quote item's rating request from its detail rows (6.11, decision 11): priced
// again with the referral lifted and no loading, it must give exactly the stored price.

beforeAll(() => setUpPolicyWorld());
beforeEach(() => resetPolicyWorld());
afterAll(() => closeDb());

async function stored(itemId: string) {
  const [item] = await getDb().select().from(quoteItems).where(eq(quoteItems.id, itemId));
  const options = await getDb()
    .select()
    .from(quoteItemOptions)
    .where(eq(quoteItemOptions.quoteItemId, itemId));
  const factors = await getDb()
    .select()
    .from(quoteItemFactors)
    .where(eq(quoteItemFactors.quoteItemId, itemId))
    .orderBy(asc(quoteItemFactors.id));
  return { item: item!, options, factors };
}

describe("itemRequest (6.11)", () => {
  for (const product of ["car", "home", "business"] as const) {
    it(`rebuilt rows re-price to the stored premium: ${product}`, async () => {
      const { itemId } = await savedReferral({ product });
      const built = await withTx(getDb(), (tx) => itemRequest(tx, itemId));
      expect(built).not.toBeNull();
      const priced = priceQuote([{ ...built!.request, underwriterApproved: true }]).items[0]!;
      const saved = await stored(itemId);

      expect(priced.options.map((o) => [o.coverLevel, o.annualPremiumPence])).toEqual(
        expect.arrayContaining(
          saved.options.map((o) => [o.coverLevel, o.annualPremiumPence] as const),
        ),
      );
      expect(priced.options).toHaveLength(saved.options.length);
      expect(priced.factors.map((f) => f.factor).sort()).toEqual(
        saved.factors.map((f) => f.factor).sort(),
      );
      expect(built!.savedOn).toBe("2026-12-01");
    });
  }

  it("the cover level is the one saved", async () => {
    const { itemId } = await savedReferral({ product: "car", coverLevel: "essential" });
    const built = await withTx(getDb(), (tx) => itemRequest(tx, itemId));
    expect(built!.request.coverLevel).toBe("essential");
  });

  it("a missing item is null", async () => {
    const built = await withTx(getDb(), (tx) =>
      itemRequest(tx, "01890000-0000-7000-8000-000000000000"),
    );
    expect(built).toBeNull();
  });
});
