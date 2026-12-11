import type { RowData } from "#/server/imports/datasets";
import type { ImportDataset, Product } from "#/server/db/schema/values";

import { CAMPAIGNS, type Campaign } from "../seed/acquisition.ts";
import { Rng, SEED_FROM, SEED_TO } from "../seed/random.ts";
import type { MarketingFacts, QuoteFact } from "./facts.ts";
import {
  AFFILIATE_CLICKS_PER_QUOTE,
  APPEARANCE_CLICK_RATE,
  CLICK_THROUGH_RATE,
  COST_PER_CLICK,
  FALLBACK_CONVERSION,
  COST_PER_POLICY,
  EMAIL,
  EMAIL_FIRST_SEND,
  EMAIL_SEND_EVERY_DAYS,
  FIRST_WEEK,
  LAST_WEEK,
  MARKETING_SEED,
  QUIET_WEEK_SHARE,
  QUOTES_PER_CLICK_THROUGH,
  type Range,
  SALES_MISMATCH,
  SALES_MISMATCH_CHANCE,
  SITE_FEE,
  TARGET_BAND,
  WEEKLY_NOISE,
} from "./targets.ts";

// The three datasets' rows, worked back from the quotes and policies (6.14, decisions 19–25).
// Every random draw comes from a stream named by what it's for, so the rows never depend on the
// order anything is visited in, and the same facts always give the same rows.

export type MarketingRows = Record<ImportDataset, RowData[]>;

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) =>
  isoDay(new Date(new Date(`${day}T00:00:00Z`).getTime() + n * DAY));

/** The Monday (UTC) of a moment's week */
export function weekOf(d: Date): string {
  return addDays(isoDay(d), -((d.getUTCDay() + 6) % 7));
}

const WEEKS: readonly string[] = (() => {
  const weeks = [];
  for (let w = FIRST_WEEK; w <= LAST_WEEK; w = addDays(w, 7)) weeks.push(w);
  return weeks;
})();

const root = new Rng(MARKETING_SEED);
const between = (rng: Rng, [low, high]: Range) => low + rng.next() * (high - low);
const intBetween = (rng: Rng, [low, high]: Range) =>
  low + Math.floor(rng.next() * (high - low + 1));

function count<K>(map: Map<K, number>, key: K, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by);
}

const inWindow = (d: Date) => d >= SEED_FROM && d <= SEED_TO;
const inWeeks = (d: Date) => {
  const week = weekOf(d);
  return week >= FIRST_WEEK && week <= LAST_WEEK;
};

export function buildMarketingRows(facts: MarketingFacts): MarketingRows {
  const quotes = facts.quotes.filter((q) => inWindow(q.createdAt));
  const byId = new Map(quotes.map((q) => [q.id, q]));
  const policies = facts.policies.filter((p) => byId.has(p.quoteId) && inWindow(p.createdAt));
  return {
    marketing_spend: spendRows(quotes, policies, byId),
    comparison_site_fees: feeRows(quotes, policies, byId),
    email_campaigns: emailRows(quotes),
  };
}

type Policy = MarketingFacts["policies"][number];

// marketing_spend (decision 21) ------------------------------------------------------------------

function spendRows(quotes: QuoteFact[], policies: Policy[], byId: Map<string, QuoteFact>) {
  const rows: RowData[] = [];
  const paid = CAMPAIGNS.filter((c) => c.channel !== "email");

  // Quotes (priced, in the file weeks) and their policies by campaign and week, and each channel
  // and product's conversion over the whole window
  // Every quote started came from a click; only priced ones can sell
  const startedBy = new Map<string, number>();
  const quotesBy = new Map<string, number>();
  const salesBy = new Map<string, number>();
  const groupQuotes = new Map<string, number>();
  const groupPolicies = new Map<string, number>();
  for (const q of quotes) {
    if (!q.acquisition.campaign || !inWeeks(q.createdAt)) continue;
    count(startedBy, `${q.acquisition.campaign}|${weekOf(q.createdAt)}`);
    if (q.products.length === 0) continue;
    count(quotesBy, `${q.acquisition.campaign}|${weekOf(q.createdAt)}`);
    count(groupQuotes, `${q.acquisition.channel}|${q.products[0]}`);
  }
  for (const p of policies) {
    const q = byId.get(p.quoteId)!;
    if (!q.acquisition.campaign) continue;
    if (inWeeks(p.createdAt)) count(salesBy, `${q.acquisition.campaign}|${weekOf(p.createdAt)}`);
    if (inWeeks(q.createdAt)) count(groupPolicies, `${q.acquisition.channel}|${q.products[0]}`);
  }

  for (const campaign of paid) {
    const channel = campaign.channel as keyof typeof COST_PER_POLICY;
    const product = campaign.product as Product;
    const weeksRun = WEEKS.filter(
      (w) => w >= (firstWeek(quotes, campaign) ?? "9999") && w <= LAST_WEEK,
    );
    if (weeksRun.length === 0) continue;
    const rng = root.fork(`spend:${campaign.campaign}`);
    const [low, high] = COST_PER_POLICY[channel][product];
    const target = low + (high - low) * between(rng, TARGET_BAND);

    if (channel === "affiliate") {
      // Paid per sale, in the week of the sale
      for (const week of weeksRun) {
        const w = rng.fork(week);
        const started = startedBy.get(`${campaign.campaign}|${week}`) ?? 0;
        const sales = salesBy.get(`${campaign.campaign}|${week}`) ?? 0;
        const clicks = Math.max(
          started,
          Math.round(Math.max(started, 0.5) * between(w, AFFILIATE_CLICKS_PER_QUOTE)),
        );
        rows.push(
          spendRow(
            week,
            campaign,
            Math.round(sales * target),
            clicks,
            CLICK_THROUGH_RATE.affiliate,
            w,
          ),
        );
      }
      continue;
    }

    // Spend follows the expected policies, smoothed, with noise and a floor, then scaled so the
    // campaign's total is its target cost per policy
    // A group that sold nothing still paid for its clicks (checkpoint review): assume a low rate
    const conversion =
      (groupPolicies.get(`${channel}|${product}`) ?? 0) /
        Math.max(1, groupQuotes.get(`${channel}|${product}`) ?? 0) || FALLBACK_CONVERSION;
    const expected = weeksRun.map(
      (w) => (quotesBy.get(`${campaign.campaign}|${w}`) ?? 0) * conversion,
    );
    const total = expected.reduce((a, b) => a + b, 0);
    const mean = total / weeksRun.length || 1;
    const raw = weeksRun.map((week, i) => {
      const noise = 1 + (rng.fork(`noise:${week}`).next() * 2 - 1) * WEEKLY_NOISE;
      return Math.max(expected[i]!, QUIET_WEEK_SHARE * mean) * noise;
    });
    const rawTotal = raw.reduce((a, b) => a + b, 0);
    const budget = target * total;
    for (const [i, week] of weeksRun.entries()) {
      const w = rng.fork(week);
      const spend = Math.max(1, Math.round((raw[i]! / rawTotal) * budget));
      const started = startedBy.get(`${campaign.campaign}|${week}`) ?? 0;
      const clicks = Math.max(started, Math.round(spend / between(w, COST_PER_CLICK[channel])));
      rows.push(spendRow(week, campaign, spend, clicks, CLICK_THROUGH_RATE[channel], w));
    }
  }
  return rows.sort(by("week", "channel", "platform", "campaign"));
}

function firstWeek(quotes: QuoteFact[], campaign: Campaign): string | null {
  let first: string | null = null;
  for (const q of quotes) {
    if (q.acquisition.campaign !== campaign.campaign || !inWeeks(q.createdAt)) continue;
    const week = weekOf(q.createdAt);
    if (!first || week < first) first = week;
  }
  return first;
}

function spendRow(
  week: string,
  campaign: Campaign,
  spend: number,
  clicks: number,
  rate: Range,
  rng: Rng,
): RowData {
  return {
    week,
    channel: campaign.channel,
    platform: campaign.platform,
    campaign: campaign.campaign,
    spend_pence: spend,
    impressions: Math.max(clicks, Math.ceil(clicks / between(rng, rate))),
    clicks,
  };
}

// comparison_site_fees (decision 22) -------------------------------------------------------------

function feeRows(quotes: QuoteFact[], policies: Policy[], byId: Map<string, QuoteFact>) {
  const started = new Map<string, number>();
  const sold = new Map<string, number>();
  for (const q of quotes) {
    if (q.acquisition.channel !== "comparison_site" || !inWeeks(q.createdAt)) continue;
    for (const product of new Set(q.products)) {
      count(started, `${weekOf(q.createdAt)}|${q.acquisition.campaign}|${product}`);
    }
  }
  for (const p of policies) {
    const q = byId.get(p.quoteId)!;
    if (q.acquisition.channel !== "comparison_site" || !inWeeks(p.createdAt)) continue;
    count(sold, `${weekOf(p.createdAt)}|${q.acquisition.campaign}|${p.product}`);
  }
  const rows: RowData[] = [];
  for (const key of new Set([...started.keys(), ...sold.keys()])) {
    const [week, site, product] = key.split("|") as [string, string, "car" | "home"];
    if (product !== "car" && product !== "home") continue;
    const fee = Math.round(between(root.fork(`fee:${site}:${product}`), SITE_FEE[product]));
    const rng = root.fork(`fees:${key}`);
    const quotesStarted = started.get(key) ?? 0;
    const clickThroughs = Math.ceil(quotesStarted / between(rng, QUOTES_PER_CLICK_THROUGH));
    const appearances = Math.ceil(Math.max(clickThroughs, 1) / between(rng, APPEARANCE_CLICK_RATE));
    const sales = sold.get(key) ?? 0;
    let reported = sales;
    if (rng.chance(SALES_MISMATCH_CHANCE)) {
      const gap = intBetween(rng, SALES_MISMATCH);
      reported = sales - gap >= 0 && rng.chance(0.5) ? sales - gap : sales + gap;
    }
    rows.push({
      week,
      site,
      product,
      appearances,
      click_throughs: clickThroughs,
      sales_reported: reported,
      fee_pence: reported * fee,
    });
  }
  return rows.sort(by("week", "site", "product"));
}

// email_campaigns (decision 23) ------------------------------------------------------------------

function emailRows(quotes: QuoteFact[]) {
  // The list: everyone who had quoted before the day (plan ruling: the audience of a cross-sell is
  // existing customers, policyholders or not)
  const joined = new Map<string, Date>();
  for (const q of quotes) {
    const known = joined.get(q.customerId);
    if (!known || q.createdAt < known) joined.set(q.customerId, q.createdAt);
  }
  const joinDays = [...joined.values()].map(isoDay).sort();
  const listOn = (day: string) => {
    let n = 0;
    for (const d of joinDays) if (d < day) n++;
    return n;
  };

  const rows: RowData[] = [];
  for (const campaign of CAMPAIGNS.filter((c) => c.channel === "email")) {
    const sends: string[] = [];
    for (let d = EMAIL_FIRST_SEND[campaign.campaign]!; d <= isoDay(SEED_TO);) {
      sends.push(d);
      d = addDays(d, EMAIL_SEND_EVERY_DAYS);
    }
    const days = quotes
      .filter(
        (q) => q.acquisition.channel === "email" && q.acquisition.campaign === campaign.campaign,
      )
      .map((q) => isoDay(q.createdAt));
    for (const [i, day] of sends.entries()) {
      const next = sends[i + 1] ?? "9999-12-31";
      const answered = days.filter((d) => (i === 0 || d >= day) && d < next).length;
      const rng = root.fork(`email:${campaign.campaign}:${day}`);
      const list = Math.max(1, listOn(day));
      let sent = Math.max(1, Math.round(list * between(rng, EMAIL.sent)));
      let delivered = Math.round(sent * between(rng, EMAIL.delivered));
      let opened = Math.round(delivered * between(rng, EMAIL.opened));
      const clicked = Math.max(answered, Math.round(delivered * between(rng, EMAIL.clicked)));
      opened = Math.max(opened, clicked);
      delivered = Math.max(delivered, opened);
      sent = Math.max(sent, delivered);
      const unsubscribed = Math.round(delivered * between(rng, EMAIL.unsubscribed));
      rows.push({
        send_date: day,
        campaign: campaign.campaign,
        product: campaign.product,
        sent,
        delivered,
        opened,
        clicked,
        unsubscribed,
        cost_pence: Math.round(
          between(rng, EMAIL.costPerSend) + sent * between(rng, EMAIL.costPerEmail),
        ),
      });
    }
  }
  return rows.sort(by("send_date", "campaign"));
}

function by(...keys: string[]) {
  return (a: RowData, b: RowData) => {
    for (const key of keys) {
      const x = String(a[key] ?? "");
      const y = String(b[key] ?? "");
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  };
}
