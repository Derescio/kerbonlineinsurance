import { describe, expect, it } from "vite-plus/test";

import { checkRow, DATASETS, matchHeaders, type Cell } from "./datasets";

// The three import datasets (6.12, decisions 6 and 7): each row is checked on its own here; the
// whole file (sheets, duplicates, limits) in check.ts.

const PERIOD = "2026-11";

const spend: Record<string, Cell> = {
  week: "2026-11-02",
  channel: "paid_search",
  platform: "google",
  campaign: "brand_car",
  spend_pence: 184500,
  impressions: 92000,
  clicks: 3100,
};
const fees: Record<string, Cell> = {
  week: "2026-11-02",
  site: "gocompare",
  product: "car",
  appearances: 41000,
  click_throughs: 2300,
  sales_reported: 61,
  fee_pence: 4575000,
};
const email: Record<string, Cell> = {
  send_date: "2026-11-12",
  campaign: "black_friday",
  product: "home",
  sent: 20000,
  delivered: 19650,
  opened: 8200,
  clicked: 1100,
  unsubscribed: 40,
  cost_pence: 15000,
};

function problems(result: ReturnType<typeof checkRow>) {
  return result.ok ? [] : result.problems;
}

describe("checkRow", () => {
  it("passes a good row of each dataset", () => {
    expect(checkRow("marketing_spend", spend, PERIOD)).toEqual({ ok: true, data: spend });
    expect(checkRow("comparison_site_fees", fees, PERIOD)).toEqual({ ok: true, data: fees });
    expect(checkRow("email_campaigns", email, PERIOD)).toEqual({ ok: true, data: email });
  });

  it("reads digits typed as text as numbers", () => {
    const result = checkRow("marketing_spend", { ...spend, spend_pence: "184500" }, PERIOD);
    expect(result).toEqual({ ok: true, data: spend });
  });

  it("makes negative and fractional numbers problems", () => {
    expect(problems(checkRow("marketing_spend", { ...spend, clicks: -1 }, PERIOD))).toEqual([
      { column: "clicks", message: 'clicks must be a whole number. Found "-1"' },
    ]);
    expect(
      problems(checkRow("marketing_spend", { ...spend, spend_pence: 1845.5 }, PERIOD)),
    ).toEqual([
      {
        column: "spend_pence",
        message: 'spend_pence must be a whole number of pence. Found "1845.5"',
      },
    ]);
  });

  it("makes money with a comma or £ a problem, not a number", () => {
    expect(
      problems(checkRow("marketing_spend", { ...spend, spend_pence: "1,845.00" }, PERIOD)),
    ).toEqual([
      {
        column: "spend_pence",
        message: 'spend_pence must be a whole number of pence. Found "1,845.00"',
      },
    ]);
    expect(
      problems(checkRow("marketing_spend", { ...spend, spend_pence: "£1845" }, PERIOD)),
    ).toEqual([
      {
        column: "spend_pence",
        message: 'spend_pence must be a whole number of pence. Found "£1845"',
      },
    ]);
  });

  it("reads an Excel date cell like YYYY-MM-DD text", () => {
    const cell = new Date(Date.UTC(2026, 10, 2));
    expect(checkRow("marketing_spend", { ...spend, week: cell }, PERIOD)).toEqual({
      ok: true,
      data: spend,
    });
  });

  it("needs week to be a Monday", () => {
    expect(problems(checkRow("marketing_spend", { ...spend, week: "2026-11-03" }, PERIOD))).toEqual(
      [{ column: "week", message: 'week must be a Monday. Found "2026-11-03"' }],
    );
  });

  it("makes a bad date a problem", () => {
    expect(
      problems(checkRow("email_campaigns", { ...email, send_date: "12/11/2026" }, PERIOD)),
    ).toEqual([
      { column: "send_date", message: 'send_date must be a date (YYYY-MM-DD). Found "12/11/2026"' },
    ]);
  });

  it("makes a row outside the month a problem", () => {
    expect(problems(checkRow("marketing_spend", { ...spend, week: "2026-12-07" }, PERIOD))).toEqual(
      [{ column: "week", message: "Week 2026-12-07 isn’t in November 2026" }],
    );
    expect(
      problems(checkRow("email_campaigns", { ...email, send_date: "2026-10-31" }, PERIOD)),
    ).toEqual([{ column: "send_date", message: "Send date 2026-10-31 isn’t in November 2026" }]);
  });

  it("allows only the paid channels on marketing spend", () => {
    expect(
      problems(checkRow("marketing_spend", { ...spend, channel: "comparison_site" }, PERIOD)),
    ).toEqual([
      {
        column: "channel",
        message:
          'channel must be one of paid_search, paid_social, affiliate. Found "comparison_site"',
      },
    ]);
  });

  it("allows only COMPARISON_SITES as a site", () => {
    expect(problems(checkRow("comparison_site_fees", { ...fees, site: "CTM" }, PERIOD))).toEqual([
      {
        column: "site",
        message:
          'site must be one of comparethemarket, gocompare, moneysupermarket, confused. Found "CTM"',
      },
    ]);
  });

  it("allows a blank product on email campaigns only", () => {
    expect(checkRow("email_campaigns", { ...email, product: null }, PERIOD)).toEqual({
      ok: true,
      data: { ...email, product: null },
    });
    expect(checkRow("email_campaigns", { ...email, product: "  " }, PERIOD)).toEqual({
      ok: true,
      data: { ...email, product: null },
    });
    expect(problems(checkRow("comparison_site_fees", { ...fees, product: null }, PERIOD))).toEqual([
      { column: "product", message: "product must be car, home or business" },
    ]);
  });

  it("refuses a campaign that isn't a slug", () => {
    for (const campaign of ["=SUM(A1)", "Black Friday!", "a".repeat(65), "-start"]) {
      expect(problems(checkRow("marketing_spend", { ...spend, campaign }, PERIOD))).toEqual([
        {
          column: "campaign",
          message: `campaign must use only a–z, 0–9, - and _. Found "${campaign}"`,
        },
      ]);
    }
    expect(checkRow("marketing_spend", { ...spend, campaign: "a".repeat(64) }, PERIOD).ok).toBe(
      true,
    );
  });

  it("says what it found in every refused cell, as an uploader typed it", () => {
    const row = {
      week: "1",
      channel: "IG",
      platform: "instagram",
      campaign: "CAR+HOME",
      spend_pence: "$500",
      impressions: "25000",
      clicks: "25",
    };
    expect(problems(checkRow("marketing_spend", row, PERIOD))).toEqual([
      { column: "week", message: 'week must be a date (YYYY-MM-DD). Found "1"' },
      {
        column: "channel",
        message: 'channel must be one of paid_search, paid_social, affiliate. Found "IG"',
      },
      {
        column: "platform",
        message:
          'platform must be one of google, bing, meta, tiktok, linkedin, snapchat, pinterest, x, awin, cj, impact, other. Found "instagram"',
      },
      { column: "campaign", message: 'campaign must use only a–z, 0–9, - and _. Found "CAR+HOME"' },
      {
        column: "spend_pence",
        message: 'spend_pence must be a whole number of pence. Found "$500"',
      },
    ]);
  });

  it("says nothing found for a blank cell", () => {
    expect(problems(checkRow("marketing_spend", { ...spend, channel: null }, PERIOD))).toEqual([
      { column: "channel", message: "channel must be one of paid_search, paid_social, affiliate" },
    ]);
  });

  it("takes a platform that belongs to the channel, or other", () => {
    for (const [channel, platform] of [
      ["paid_search", "bing"],
      ["paid_social", "tiktok"],
      ["affiliate", "awin"],
      ["paid_social", "other"],
    ]) {
      expect(checkRow("marketing_spend", { ...spend, channel, platform }, PERIOD).ok).toBe(true);
    }
  });

  it("refuses a platform from another channel, and says which belong", () => {
    expect(
      problems(
        checkRow(
          "marketing_spend",
          { ...spend, channel: "paid_social", platform: "google" },
          PERIOD,
        ),
      ),
    ).toEqual([
      {
        column: "platform",
        message:
          'platform for paid_social must be one of meta, tiktok, linkedin, snapchat, pinterest, x, other. Found "google"',
      },
    ]);
  });

  it("refuses a platform that isn't on the list, case and all", () => {
    expect(problems(checkRow("marketing_spend", { ...spend, platform: "Meta" }, PERIOD))).toEqual([
      {
        column: "platform",
        message:
          'platform must be one of google, bing, meta, tiktok, linkedin, snapchat, pinterest, x, awin, cj, impact, other. Found "Meta"',
      },
    ]);
  });

  it("names the columns of each sense check", () => {
    expect(problems(checkRow("marketing_spend", { ...spend, clicks: 92001 }, PERIOD))).toEqual([
      { column: "clicks", message: "clicks can’t be more than impressions" },
    ]);
    expect(
      problems(checkRow("comparison_site_fees", { ...fees, click_throughs: 41001 }, PERIOD)),
    ).toEqual([
      { column: "click_throughs", message: "click_throughs can’t be more than appearances" },
    ]);
    expect(
      problems(
        checkRow(
          "email_campaigns",
          { ...email, delivered: 20001, opened: 20002, clicked: 20003, unsubscribed: 20004 },
          PERIOD,
        ),
      ),
    ).toEqual([
      { column: "delivered", message: "delivered can’t be more than sent" },
      { column: "opened", message: "opened can’t be more than delivered" },
      { column: "clicked", message: "clicked can’t be more than opened" },
      { column: "unsubscribed", message: "unsubscribed can’t be more than delivered" },
    ]);
  });

  it("reports every problem in a row, in column order", () => {
    expect(
      problems(
        checkRow("marketing_spend", { ...spend, channel: "tv", clicks: "lots" }, PERIOD),
      ).map((p) => p.column),
    ).toEqual(["channel", "clicks"]);
  });
});

describe("matchHeaders", () => {
  it("ignores case and surrounding spaces, in any order", () => {
    const headers = [
      " Clicks",
      "WEEK ",
      "channel",
      "Platform",
      "campaign",
      "spend_pence",
      "impressions",
    ];
    expect(matchHeaders("marketing_spend", headers)).toEqual({
      ok: true,
      order: ["clicks", "week", "channel", "platform", "campaign", "spend_pence", "impressions"],
    });
  });

  it("names unknown and missing headers", () => {
    expect(
      matchHeaders("marketing_spend", [
        "week",
        "channel",
        "platform",
        "campaign",
        "spend",
        "impressions",
      ]),
    ).toEqual({
      ok: false,
      problems: [
        { column: "spend", message: "Unknown column 'spend'" },
        { column: "spend_pence", message: "Missing column 'spend_pence'" },
        { column: "clicks", message: "Missing column 'clicks'" },
      ],
    });
  });

  it("names a repeated header", () => {
    const headers = [...DATASETS.marketing_spend.columns, "week"];
    expect(matchHeaders("marketing_spend", headers)).toEqual({
      ok: false,
      problems: [{ column: "week", message: "Column 'week' appears twice" }],
    });
  });
});

describe("the 6.13 endpoint's rules for the registry", () => {
  it("has no column starting with an underscore (the endpoint's own fields do)", () => {
    for (const spec of Object.values(DATASETS)) {
      expect(spec.columns.filter((c) => c.startsWith("_"))).toEqual([]);
    }
  });

  it("has no dataset called withdrawals (that path is the withdrawals feed)", () => {
    expect(Object.keys(DATASETS)).not.toContain("withdrawals");
  });
});
