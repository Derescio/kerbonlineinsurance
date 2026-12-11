import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { quotes } from "#/server/db/schema";
import { truncateAll } from "#/test/db";
import { makePolicy, makeQuote } from "#/test/factories";

import { readMarketingFacts } from "./marketing-fact-rows";

// What `vp run marketing:files` reads from `dev` (6.14, decision 19): the window's quotes with
// their channel and products, and the policies bought from them.

const WINDOW = { from: new Date("2025-11-01T00:00:00Z"), to: new Date("2026-10-31T23:59:59Z") };

beforeEach(truncateAll);
afterAll(closeDb);

describe("readMarketingFacts", () => {
  it("reads the window's quotes and policies, and nothing outside it", async () => {
    const inside = await makeQuote({
      products: ["car", "home"],
      acquisitionChannel: "paid_search",
      acquisitionPlatform: "google",
      acquisitionCampaign: "car-brand-search",
      createdAt: new Date("2026-03-04T10:00:00Z"),
    });
    const outside = await makeQuote({ createdAt: new Date("2026-12-10T10:00:00Z") });
    const policy = await makePolicy({
      quoteId: inside.quote.id,
      customerId: inside.quote.customerId,
      quoteItemId: inside.items[0]!.item.id,
      product: "car",
      createdAt: new Date("2026-03-05T10:00:00Z"),
    } as never);
    await makePolicy({
      quoteId: outside.quote.id,
      customerId: outside.quote.customerId,
      quoteItemId: outside.items[0]!.item.id,
      product: "car",
    } as never);

    const facts = await readMarketingFacts(getDb(), WINDOW);

    expect(facts.quotes).toEqual([
      {
        id: inside.quote.id,
        customerId: inside.quote.customerId,
        createdAt: new Date("2026-03-04T10:00:00Z"),
        acquisition: { channel: "paid_search", platform: "google", campaign: "car-brand-search" },
        products: ["car", "home"],
      },
    ]);
    expect(facts.policies).toEqual([
      { quoteId: inside.quote.id, product: "car", createdAt: policy.createdAt },
    ]);
    // The quote outside the window is still there, just not read
    expect(await getDb().select().from(quotes).where(eq(quotes.id, outside.quote.id))).toHaveLength(
      1,
    );
  });
});
