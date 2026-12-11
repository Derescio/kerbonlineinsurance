import { beforeAll, describe, expect, it } from "vite-plus/test";

import { checkFile } from "#/server/imports/check";
import { readCsv, readWorkbook } from "#/server/imports/parse";
import type { ImportDataset } from "#/server/db/schema/values";
import { expandCatalogue } from "#/server/reference/catalogue/expand";
import { CATALOGUE_SOURCES } from "#/server/reference/catalogue/index";
import { RATING_SOURCES } from "#/server/reference/rating/index";

import { generateSeed } from "../seed/generate.ts";
import type { SeedContext } from "../seed/types.ts";
import { factsFromPlan, type MarketingFacts } from "./facts.ts";
import { buildMarketingRows, type MarketingRows } from "./generate.ts";
import { COST_PER_CLICK, COST_PER_POLICY, FIRST_WEEK, LAST_WEEK } from "./targets.ts";
import { marketingFiles } from "./write.ts";

// The marketing files (6.14, decisions 19–25), worked back from a 2000-customer seed plan.

const hex = (n: number) => n.toString(16).padStart(12, "0");
const context = (crowdSize: number): SeedContext => ({
  catalogue: expandCatalogue(CATALOGUE_SOURCES).map((row, i) => ({
    ...row,
    id: `00000000-0000-4000-8000-${hex(i)}`,
  })),
  versions: {
    car: { id: "00000000-0000-4000-8000-c00000000001", source: RATING_SOURCES[0]! },
    home: { id: "00000000-0000-4000-8000-c00000000002", source: RATING_SOURCES[1]! },
    business: { id: "00000000-0000-4000-8000-c00000000003", source: RATING_SOURCES[2]! },
  },
  inbox: { local: "damionwilson", domain: "opsedsolutions.com" },
  crowdSize,
});

const monday = (d: Date) => {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
};
const inWeeks = (d: Date) => monday(d) >= FIRST_WEEK && monday(d) <= LAST_WEEK;

let facts: MarketingFacts;
let rows: MarketingRows;
let files: { path: string; bytes: Uint8Array }[];
beforeAll(async () => {
  facts = factsFromPlan(generateSeed(context(2000)));
  rows = buildMarketingRows(facts);
  files = await marketingFiles(rows);
}, 120_000);

describe("buildMarketingRows", () => {
  it("the same facts give the same bytes", async () => {
    const again = await marketingFiles(buildMarketingRows(facts));
    expect(again.map((f) => f.path)).toEqual(files.map((f) => f.path));
    for (const [i, file] of again.entries()) {
      expect(Buffer.from(file.bytes).equals(Buffer.from(files[i]!.bytes)), file.path).toBe(true);
    }
  });

  it("every file passes 6.12's checks", async () => {
    expect(files.length).toBeGreaterThan(12);
    for (const file of files) {
      const period = /(\d{4}-\d{2})\.(xlsx|csv)$/.exec(file.path)![1]!;
      const checked = file.path.endsWith(".xlsx")
        ? checkFile(await readWorkbook(file.bytes), { format: "xlsx", dataset: null, period })
        : checkFile([await readCsv(file.bytes)], {
            format: "csv",
            dataset: /csv\/(\w+)-\d{4}-\d{2}\.csv$/.exec(file.path)![1] as ImportDataset,
            period,
          });
      expect(checked, file.path).toMatchObject({ ok: true });
    }
  });

  it("each channel and product's cost per policy over the window is inside its range", () => {
    const quoteOf = new Map(facts.quotes.map((q) => [q.id, q]));
    for (const [channel, byProduct] of Object.entries(COST_PER_POLICY)) {
      for (const [product, [low, high]] of Object.entries(byProduct)) {
        const campaigns = new Set(
          facts.quotes
            .filter((q) => q.acquisition.channel === channel && q.products[0] === product)
            .map((q) => q.acquisition.campaign),
        );
        const spend = rows.marketing_spend
          .filter((r) => r.channel === channel && campaigns.has(r.campaign as string))
          .reduce((sum, r) => sum + (r.spend_pence as number), 0);
        const policies = facts.policies.filter((p) => {
          const q = quoteOf.get(p.quoteId)!;
          return (
            q.acquisition.channel === channel &&
            q.products[0] === product &&
            inWeeks(channel === "affiliate" ? p.createdAt : q.createdAt)
          );
        }).length;
        if (policies < 5) continue;
        const cost = spend / policies;
        expect(cost, `${channel} ${product}`).toBeGreaterThanOrEqual(low);
        expect(cost, `${channel} ${product}`).toBeLessThanOrEqual(high);
      }
    }
  });

  it("clicks are never fewer than the week's quotes, and email clicks cover the quotes before the next send", () => {
    const quotesIn = (campaign: string, week: string) =>
      facts.quotes.filter(
        (q) => q.acquisition.campaign === campaign && monday(q.createdAt) === week,
      ).length;
    for (const r of rows.marketing_spend) {
      expect(r.clicks as number).toBeGreaterThanOrEqual(
        quotesIn(r.campaign as string, r.week as string),
      );
      expect(r.clicks as number).toBeLessThanOrEqual(r.impressions as number);
    }
    const byCampaign = new Map<string, string[]>();
    for (const r of rows.email_campaigns) {
      byCampaign.set(r.campaign as string, [
        ...(byCampaign.get(r.campaign as string) ?? []),
        r.send_date as string,
      ]);
    }
    for (const r of rows.email_campaigns) {
      const sends = byCampaign.get(r.campaign as string)!;
      const next = sends[sends.indexOf(r.send_date as string) + 1] ?? "9999-12-31";
      const first = sends[0] === r.send_date;
      const covered = facts.quotes.filter((q) => {
        const day = q.createdAt.toISOString().slice(0, 10);
        return (
          q.acquisition.channel === "email" &&
          q.acquisition.campaign === r.campaign &&
          (first || day >= (r.send_date as string)) &&
          day < next
        );
      }).length;
      expect(r.clicked as number, `${r.campaign} ${r.send_date}`).toBeGreaterThanOrEqual(covered);
    }
  });

  it("comparison sites' reported sales differ from Kerb's in some weeks, by 1 to 3, and match in most", () => {
    const quoteOf = new Map(facts.quotes.map((q) => [q.id, q]));
    let differ = 0;
    for (const r of rows.comparison_site_fees) {
      const kerb = facts.policies.filter((p) => {
        const q = quoteOf.get(p.quoteId)!;
        return (
          q.acquisition.campaign === r.site &&
          p.product === r.product &&
          monday(p.createdAt) === r.week
        );
      }).length;
      const gap = Math.abs((r.sales_reported as number) - kerb);
      expect(gap).toBeLessThanOrEqual(3);
      if (gap > 0) differ++;
    }
    const share = differ / rows.comparison_site_fees.length;
    expect(share).toBeGreaterThan(0.05);
    expect(share).toBeLessThan(0.25);
  });

  it("weeks run Monday 3 Nov 2025 to Monday 26 Oct 2026", () => {
    const weeks = [...rows.marketing_spend, ...rows.comparison_site_fees].map(
      (r) => r.week as string,
    );
    expect(weeks.reduce((a, b) => (a < b ? a : b))).toBe(FIRST_WEEK);
    expect(weeks.reduce((a, b) => (a > b ? a : b))).toBe(LAST_WEEK);
  });

  it("a campaign whose channel and product sold nothing still costs what its clicks cost (checkpoint review)", () => {
    const quotes = Array.from({ length: 40 }, (_, i) => ({
      id: `q-${i}`,
      customerId: `c-${i}`,
      createdAt: new Date(Date.UTC(2026, 2, 2 + i * 3, 10)),
      acquisition: {
        channel: "paid_social" as const,
        platform: "linkedin" as const,
        campaign: "business-trades-lead",
      },
      products: ["business" as const],
    }));
    const spend = buildMarketingRows({ quotes, policies: [] }).marketing_spend;
    expect(spend.length).toBeGreaterThan(0);
    const total = spend.reduce((sum, r) => sum + (r.spend_pence as number), 0);
    const clicks = spend.reduce((sum, r) => sum + (r.clicks as number), 0);
    expect(total / clicks).toBeGreaterThanOrEqual(COST_PER_CLICK.paid_social[0] / 2);
  });

  it("ignores quotes outside the seed window", async () => {
    const late = facts.quotes.find((q) => q.acquisition.channel === "paid_search")!;
    const withLate: MarketingFacts = {
      quotes: [
        ...facts.quotes,
        { ...late, id: "late-quote", createdAt: new Date("2026-12-10T10:00:00Z") },
      ],
      policies: [
        ...facts.policies,
        { quoteId: "late-quote", product: "car", createdAt: new Date("2026-12-10T11:00:00Z") },
      ],
    };
    const again = await marketingFiles(buildMarketingRows(withLate));
    expect(again.map((f) => Buffer.from(f.bytes).toString("base64"))).toEqual(
      files.map((f) => Buffer.from(f.bytes).toString("base64")),
    );
  });
});
