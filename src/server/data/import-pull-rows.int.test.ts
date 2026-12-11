import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { importBatches, importPulls } from "#/server/db/schema";
import { truncateAll } from "#/test/db";
import { makeImportBatch, makeImportRows, makeStaff } from "#/test/factories";

import { logPull, readRowsPage, readWithdrawalsPage, stampCollected } from "./import-pull-rows";

// The 6.13 endpoint's reads and writes (decisions 7, 12, 14 and 16): keyset pages on
// (updated_at, id), the collected_at stamp and the pull log.

const db = () => getDb();
const at = (iso: string) => new Date(iso);

beforeEach(truncateAll);
afterAll(closeDb);

async function withdraw(batchId: string) {
  const staff = await makeStaff({ roles: ["data_uploader"] });
  await db()
    .update(importBatches)
    .set({ status: "withdrawn", withdrawnBy: staff.userId, withdrawnAt: new Date() })
    .where(eq(importBatches.id, batchId));
}

describe("readRowsPage", () => {
  it("reads only ready batches of the dataset", async () => {
    const ready = await makeImportBatch({ rowCount: 2 });
    await makeImportRows(ready.id, 2);
    const gone = await makeImportBatch({ rowCount: 1, period: "2026-10" });
    await makeImportRows(gone.id, 1);
    await withdraw(gone.id);
    const email = await makeImportBatch({ dataset: "email_campaigns", rowCount: 1 });
    await makeImportRows(email.id, 1);

    const rows = await readRowsPage(db(), {
      dataset: "marketing_spend",
      after: null,
      from: null,
      limit: 10,
    });
    expect(rows.map((r) => [r.batchId, r.rowNumber])).toEqual([
      [ready.id, 2],
      [ready.id, 3],
    ]);
    expect(rows[0]).toMatchObject({ period: "2026-11", rowCount: 2 });
    expect(rows[0]!.data).toMatchObject({ campaign: "campaign_1" });
    expect(rows[0]!.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
  });

  it("after a position, reads strictly after it within equal timestamps", async () => {
    const batch = await makeImportBatch({ rowCount: 5 });
    await makeImportRows(batch.id, 5);
    const all = await readRowsPage(db(), {
      dataset: "marketing_spend",
      after: null,
      from: null,
      limit: 10,
    });
    expect(new Set(all.map((r) => r.updatedAt)).size).toBe(1);
    const second = all[1]!;
    const rest = await readRowsPage(db(), {
      dataset: "marketing_spend",
      after: { t: second.updatedAt, i: second.id },
      from: null,
      limit: 10,
    });
    expect(rest.map((r) => r.rowNumber)).toEqual([4, 5, 6]);
  });

  it("from reads rows at or after it", async () => {
    const batch = await makeImportBatch({ rowCount: 3 });
    const times = ["2026-12-01T01:00:00Z", "2026-12-01T02:00:00Z", "2026-12-01T03:00:00Z"];
    await makeImportRows(batch.id, 3, { updatedAt: (i) => at(times[i]!) });
    const rows = await readRowsPage(db(), {
      dataset: "marketing_spend",
      after: null,
      from: at("2026-12-01T02:00:00Z"),
      limit: 10,
    });
    expect(rows.map((r) => r.rowNumber)).toEqual([3, 4]);
    expect(rows[0]!.updatedAt).toBe("2026-12-01T02:00:00.000000Z");
  });

  it("returns limit + 1 when there are more", async () => {
    const batch = await makeImportBatch({ rowCount: 5 });
    await makeImportRows(batch.id, 5);
    const rows = await readRowsPage(db(), {
      dataset: "marketing_spend",
      after: null,
      from: null,
      limit: 2,
    });
    expect(rows).toHaveLength(3);
  });
});

describe("readWithdrawalsPage", () => {
  it("reads withdrawn and superseded batches only, in order", async () => {
    const withdrawn = await makeImportBatch({ period: "2026-09" });
    await withdraw(withdrawn.id);
    const replacement = await makeImportBatch({ period: "2026-10" });
    const replaced = await makeImportBatch({ dataset: "email_campaigns" });
    await db()
      .update(importBatches)
      .set({ status: "superseded", supersededBy: replacement.id })
      .where(eq(importBatches.id, replaced.id));

    const page = await readWithdrawalsPage(db(), { after: null, from: null, limit: 10 });
    expect(page.map((w) => [w.id, w.status])).toEqual([
      [withdrawn.id, "withdrawn"],
      [replaced.id, "superseded"],
    ]);
    expect(page[1]).toMatchObject({ dataset: "email_campaigns", period: "2026-11" });

    const after = await readWithdrawalsPage(db(), {
      after: { t: page[0]!.updatedAt, i: page[0]!.id },
      from: null,
      limit: 1,
    });
    expect(after.map((w) => w.id)).toEqual([replaced.id]);
  });
});

describe("stampCollected", () => {
  it("stamps only on the page with the last row, once", async () => {
    const batch = await makeImportBatch({ rowCount: 5 });
    const rows = await readRowsPageAfterMaking(batch.id, 5);

    expect(await stampCollected(db(), rows.slice(0, 2))).toEqual([]);
    expect(await collectedAt(batch.id)).toBeNull();

    expect(await stampCollected(db(), rows.slice(2))).toEqual([batch.id]);
    const first = await collectedAt(batch.id);
    expect(first).not.toBeNull();

    expect(await stampCollected(db(), rows)).toEqual([]);
    expect(await collectedAt(batch.id)).toEqual(first);
  });
});

describe("logPull", () => {
  it("logs a pull", async () => {
    await logPull(db(), {
      route: "rows",
      dataset: "comparison_site_fees",
      since: at("2026-12-01T00:00:00Z"),
      cursorAt: "2026-12-01T02:00:00.123456Z",
      rowCount: 12,
      status: 200,
    });
    const [pull] = await db().select().from(importPulls);
    expect(pull).toMatchObject({
      route: "rows",
      dataset: "comparison_site_fees",
      since: at("2026-12-01T00:00:00Z"),
      cursorAt: at("2026-12-01T02:00:00.123Z"),
      rowCount: 12,
      status: 200,
    });
  });
});

async function readRowsPageAfterMaking(batchId: string, count: number) {
  await makeImportRows(batchId, count);
  return readRowsPage(db(), { dataset: "marketing_spend", after: null, from: null, limit: 100 });
}

async function collectedAt(batchId: string) {
  const [batch] = await db()
    .select({ collectedAt: importBatches.collectedAt })
    .from(importBatches)
    .where(eq(importBatches.id, batchId));
  return batch!.collectedAt;
}
