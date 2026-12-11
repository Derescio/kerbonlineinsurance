import type { Acquisition } from "#/features/quote/acquisition";
import type { MarketingFacts, PolicyFact, QuoteFact } from "#/server/data/marketing-fact-rows";
import type { Product } from "#/server/db/schema/values";

import type { SeedPlan } from "../seed/types.ts";

// What the marketing files are worked back from (6.14, decision 19): each quote's start, channel
// and products, and each policy's purchase. Read from `dev` by the script, or from a seed plan in
// the tests, so the generation itself needs no database.

export type { MarketingFacts, PolicyFact, QuoteFact };

export function factsFromPlan(plan: SeedPlan): MarketingFacts {
  const products = new Map<string, Product[]>();
  for (const item of plan.quoteItems) {
    products.set(item.quoteId, [...(products.get(item.quoteId) ?? []), item.product as Product]);
  }
  return {
    quotes: plan.quotes.map((q) => ({
      id: q.id!,
      customerId: q.customerId,
      createdAt: q.createdAt!,
      acquisition: {
        channel: q.acquisitionChannel,
        platform: q.acquisitionPlatform ?? null,
        campaign: q.acquisitionCampaign ?? null,
      } as Acquisition,
      products: products.get(q.id!) ?? [],
    })),
    policies: plan.policies.map((p) => ({
      quoteId: p.quoteId,
      product: p.product as Product,
      createdAt: p.createdAt!,
    })),
  };
}
