import { and, asc, between, eq } from "drizzle-orm";

import type { Acquisition } from "#/features/quote/acquisition";
import type { Db } from "#/server/db/client";
import { policies, quoteItems, quotes } from "#/server/db/schema";
import type { Product } from "#/server/db/schema/values";

// What `vp run marketing:files` reads from `dev` (6.14, decision 19): the window's quotes with
// their channel and products, and the policies bought from them. Read-only; no personal data.

export interface QuoteFact {
  id: string;
  customerId: string;
  createdAt: Date;
  acquisition: Acquisition;
  /** One per item; empty for a draft abandoned before any price */
  products: Product[];
}

export interface PolicyFact {
  quoteId: string;
  product: Product;
  /** When it was bought */
  createdAt: Date;
}

export interface MarketingFacts {
  quotes: QuoteFact[];
  policies: PolicyFact[];
}

export async function readMarketingFacts(
  db: Db,
  window: { from: Date; to: Date },
): Promise<MarketingFacts> {
  const inWindow = between(quotes.createdAt, window.from, window.to);
  const quoteRows = await db
    .select({
      id: quotes.id,
      customerId: quotes.customerId,
      createdAt: quotes.createdAt,
      channel: quotes.acquisitionChannel,
      platform: quotes.acquisitionPlatform,
      campaign: quotes.acquisitionCampaign,
    })
    .from(quotes)
    .where(inWindow)
    .orderBy(asc(quotes.createdAt), asc(quotes.id));
  const itemRows = await db
    .select({ quoteId: quoteItems.quoteId, product: quoteItems.product })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(inWindow)
    .orderBy(asc(quoteItems.quoteId), asc(quoteItems.id));
  const policyRows = await db
    .select({
      quoteId: policies.quoteId,
      product: policies.product,
      createdAt: policies.createdAt,
    })
    .from(policies)
    .innerJoin(quotes, and(eq(quotes.id, policies.quoteId)))
    .where(inWindow)
    .orderBy(asc(policies.createdAt), asc(policies.id));

  const products = new Map<string, Product[]>();
  for (const item of itemRows) {
    products.set(item.quoteId, [...(products.get(item.quoteId) ?? []), item.product as Product]);
  }
  return {
    quotes: quoteRows.map((q) => ({
      id: q.id,
      customerId: q.customerId,
      createdAt: q.createdAt,
      // The table's checks hold these to the closed sets
      acquisition: {
        channel: q.channel,
        platform: q.platform,
        campaign: q.campaign,
      } as Acquisition,
      products: products.get(q.id) ?? [],
    })),
    policies: policyRows.map((p) => ({ ...p, product: p.product as Product })),
  };
}
