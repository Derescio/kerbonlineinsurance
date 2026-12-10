import { describe, expect, it } from "vite-plus/test";

import { DATASETS } from "./datasets";
import { decodeCursor } from "./pipeline-cursor";
import { flattenRow, nextUrl, type PipelineRow } from "./pipeline-page";

// The 6.13 page shape (decisions 8 and 9): flat rows, columns first, then five underscore fields.

const row: PipelineRow = {
  id: 17,
  batchId: "0193a0c4-0000-7000-8000-000000000001",
  period: "2026-11",
  rowNumber: 2,
  rowCount: 1,
  updatedAt: "2026-12-01T02:00:00.123456Z",
  data: {
    clicks: 40,
    week: "2026-11-02",
    channel: "paid_search",
    platform: "google_ads",
    campaign: "winter_car",
    spend_pence: 184500,
    impressions: 9000,
  },
};

describe("flattenRow", () => {
  it("puts the columns in registry order, then the five underscore fields", () => {
    const flat = flattenRow(DATASETS.marketing_spend.columns, row);
    expect(Object.keys(flat)).toEqual([
      ...DATASETS.marketing_spend.columns,
      "_row_id",
      "_batch_id",
      "_period",
      "_row_number",
      "_updated_at",
    ]);
    expect(flat).toMatchObject({
      spend_pence: 184500,
      _row_id: 17,
      _batch_id: row.batchId,
      _period: "2026-11",
      _row_number: 2,
      _updated_at: row.updatedAt,
    });
  });

  it("gives a column missing from the stored row as null", () => {
    expect(flattenRow(DATASETS.marketing_spend.columns, { ...row, data: {} }).week).toBeNull();
  });
});

describe("nextUrl", () => {
  it("keeps limit, sets cursor and drops since", () => {
    const from = new URL(
      "https://kerb.test/api/data/v1/imports/marketing_spend?since=2026-12-01T00:00:00Z&limit=2",
    );
    const next = new URL(nextUrl(from, { t: row.updatedAt, i: 17, w: row.updatedAt }));
    expect(next.pathname).toBe("/api/data/v1/imports/marketing_spend");
    expect(next.searchParams.get("limit")).toBe("2");
    expect(next.searchParams.has("since")).toBe(false);
    expect(decodeCursor(next.searchParams.get("cursor") ?? "")).toEqual({
      t: row.updatedAt,
      i: 17,
      w: row.updatedAt,
    });
  });
});
