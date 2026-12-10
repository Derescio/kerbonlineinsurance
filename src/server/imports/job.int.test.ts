import { asc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { JobRow } from "#/server/data/job-rows";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, files, importBatches, importRows, importUploads } from "#/server/db/schema";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeFile, makeImportUpload, makeStaff } from "#/test/factories";
import { importCsv, importWorkbook, SAMPLE_ROWS } from "#/test/imports";

import { CHECK_STALE_MS, COULDNT_CHECK, importsCheckHandler } from "./job";

// The imports.check job (6.12, decision 18): reads the upload's file, checks it whole, and stores
// its batches (superseding the month's older ones) or rejects it, in one transaction.

let store: MemoryObjectStore;

/** A checking upload whose file holds `bytes`, made `createdAt` (now by default) */
async function checking(
  bytes: Uint8Array,
  over: { format?: "xlsx" | "csv"; dataset?: "email_campaigns" | null; createdAt?: Date } = {},
) {
  const staff = await makeStaff({ roles: ["data_uploader"] });
  const csv = over.format === "csv";
  const file = await makeFile({
    kind: "data_import",
    ownerUserId: staff.userId,
    ...(csv ? { mime: "text/csv" as const } : {}),
  });
  store.put(file.objectKey, bytes, file.mime);
  return makeImportUpload({
    uploadedBy: staff.userId,
    fileId: file.id,
    format: over.format ?? "xlsx",
    dataset: csv ? (over.dataset ?? "email_campaigns") : null,
    createdAt: over.createdAt ?? new Date(),
  });
}

function run(uploadId: string, now = new Date()) {
  const job = { id: 1, type: "imports.check", payload: { uploadId } } as unknown as JobRow;
  return importsCheckHandler(job, { db: getDb(), now });
}

const uploadRow = async (id: string) =>
  (await getDb().select().from(importUploads).where(eq(importUploads.id, id)))[0]!;
const batchesOf = (uploadId: string) =>
  getDb()
    .select()
    .from(importBatches)
    .where(eq(importBatches.uploadId, uploadId))
    .orderBy(asc(importBatches.createdAt), asc(importBatches.dataset));

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
  store = new MemoryObjectStore();
  setObjectStore(store);
});
afterEach(() => {
  setObjectStore(null);
  vi.unstubAllEnvs();
});

describe("importsCheckHandler", () => {
  it("makes a good workbook three ready batches with every row", async () => {
    const upload = await checking(await importWorkbook());
    await run(upload.id);
    expect(await uploadRow(upload.id)).toMatchObject({ status: "accepted", errors: null });
    const batches = await batchesOf(upload.id);
    expect(batches.map((b) => [b.dataset, b.sheet, b.status, b.rowCount, b.period])).toEqual([
      ["comparison_site_fees", "comparison_site_fees", "ready", 1, "2026-11"],
      ["email_campaigns", "email_campaigns", "ready", 1, "2026-11"],
      ["marketing_spend", "marketing_spend", "ready", 2, "2026-11"],
    ]);
    const spend = batches.find((b) => b.dataset === "marketing_spend")!;
    const rows = await getDb()
      .select()
      .from(importRows)
      .where(eq(importRows.batchId, spend.id))
      .orderBy(asc(importRows.rowNumber));
    expect(rows.map((r) => [r.rowNumber, r.data])).toEqual([
      [
        2,
        {
          week: "2026-11-02",
          channel: "paid_search",
          platform: "google",
          campaign: "brand_car",
          spend_pence: 184500,
          impressions: 92000,
          clicks: 3100,
        },
      ],
      [
        3,
        {
          week: "2026-11-09",
          channel: "paid_social",
          platform: "meta",
          campaign: "home_launch",
          spend_pence: 52000,
          impressions: 61000,
          clicks: 900,
        },
      ],
    ]);
  });

  it("stores the same data from the same rows as CSV", async () => {
    const book = await checking(
      await importWorkbook({ email_campaigns: SAMPLE_ROWS.email_campaigns }),
    );
    await run(book.id);
    const csv = await checking(importCsv("email_campaigns"), { format: "csv" });
    await run(csv.id);
    const dataOf = async (uploadId: string) => {
      const [batch] = await batchesOf(uploadId);
      const rows = await getDb().select().from(importRows).where(eq(importRows.batchId, batch!.id));
      return rows.map((r) => r.data);
    };
    expect(await dataOf(csv.id)).toEqual(await dataOf(book.id));
  });

  it("rejects the file for a bad row and stores nothing", async () => {
    const upload = await checking(
      await importWorkbook({
        marketing_spend: SAMPLE_ROWS.marketing_spend,
        email_campaigns: [["2026-11-12", "Black Friday!", "home", 1, 1, 1, 1, 0, 1]],
      }),
    );
    await run(upload.id);
    expect(await uploadRow(upload.id)).toMatchObject({
      status: "rejected",
      errorTotal: 1,
      errors: [
        {
          sheet: "email_campaigns",
          row: 2,
          column: "campaign",
          message: 'campaign must use only a–z, 0–9, - and _. Found "Black Friday!"',
        },
      ],
    });
    expect(await getDb().select().from(importBatches)).toEqual([]);
    expect(await getDb().select().from(importRows)).toEqual([]);
  });

  it("supersedes the month's ready batches per dataset", async () => {
    const first = await checking(await importWorkbook(), {
      createdAt: new Date(Date.now() - 60_000),
    });
    await run(first.id);
    const second = await checking(
      await importWorkbook({ marketing_spend: SAMPLE_ROWS.marketing_spend }),
    );
    await run(second.id);
    const [replacement] = await batchesOf(second.id);
    const old = await batchesOf(first.id);
    expect(old.map((b) => [b.dataset, b.status, b.supersededBy])).toEqual([
      ["comparison_site_fees", "ready", null],
      ["email_campaigns", "ready", null],
      ["marketing_spend", "superseded", replacement!.id],
    ]);
    expect(replacement!.status).toBe("ready");
  });

  it("supersedes nothing when the re-upload is rejected", async () => {
    const first = await checking(await importWorkbook(), {
      createdAt: new Date(Date.now() - 60_000),
    });
    await run(first.id);
    const bad = await checking(await importWorkbook({ marketing_spend: [["x"]] }));
    await run(bad.id);
    expect((await batchesOf(first.id)).every((b) => b.status === "ready")).toBe(true);
  });

  it("stores an older upload finishing last as already replaced", async () => {
    const older = await checking(
      await importWorkbook({ marketing_spend: SAMPLE_ROWS.marketing_spend }),
      {
        createdAt: new Date(Date.now() - 60_000),
      },
    );
    const newer = await checking(
      await importWorkbook({ marketing_spend: SAMPLE_ROWS.marketing_spend }),
    );
    await run(newer.id);
    await run(older.id);
    const [kept] = await batchesOf(newer.id);
    const [late] = await batchesOf(older.id);
    expect(kept!.status).toBe("ready");
    expect(late).toMatchObject({ status: "superseded", supersededBy: kept!.id });
    expect((await uploadRow(older.id)).status).toBe("accepted");
  });

  it("rejects a workbook it can't read with a plain message", async () => {
    const upload = await checking(new TextEncoder().encode("PK but not a workbook"));
    await run(upload.id);
    expect(await uploadRow(upload.id)).toMatchObject({
      status: "rejected",
      errorTotal: 1,
      errors: [
        {
          sheet: null,
          row: null,
          column: null,
          message: "We couldn’t read this workbook. Save it as .xlsx and try again.",
        },
      ],
    });
  });

  it("rejects the upload as couldn’t check when the check crashes", async () => {
    const upload = await checking(await importWorkbook());
    vi.spyOn(store, "getStream").mockRejectedValue(new Error("R2 is down"));
    const result = await run(upload.id);
    expect(result).toEqual({ skipped: "check failed" });
    expect(await uploadRow(upload.id)).toMatchObject({
      status: "rejected",
      errorTotal: 1,
      errors: [{ sheet: null, row: null, column: null, message: COULDNT_CHECK }],
    });
  });

  it("rejects an upload whose file has gone", async () => {
    const upload = await checking(await importWorkbook());
    const [file] = await getDb().select().from(files).where(eq(files.id, upload.fileId));
    await store.delete(file!.objectKey);
    await run(upload.id);
    expect((await uploadRow(upload.id)).status).toBe("rejected");
  });

  it("rejects a retried check of an old upload", async () => {
    const createdAt = new Date(Date.now() - CHECK_STALE_MS - 1000);
    const upload = await checking(await importWorkbook(), { createdAt });
    await run(upload.id);
    expect(await uploadRow(upload.id)).toMatchObject({
      status: "rejected",
      errors: [{ message: COULDNT_CHECK }],
    });
    expect(await getDb().select().from(importBatches)).toEqual([]);
  });

  it("does nothing on a second run of a finished check", async () => {
    const upload = await checking(await importWorkbook());
    await run(upload.id);
    expect(await run(upload.id)).toEqual({ skipped: "already checked" });
    expect(await getDb().select().from(importBatches)).toHaveLength(3);
  });

  it("audits accept and reject as the system", async () => {
    const good = await checking(
      await importWorkbook({ marketing_spend: SAMPLE_ROWS.marketing_spend }),
    );
    await run(good.id);
    const bad = await checking(await importWorkbook({ marketing_spend: [["x"]] }));
    await run(bad.id);
    const rows = await getDb().select().from(auditLog).orderBy(asc(auditLog.id));
    expect(rows.map((r) => [r.action, r.entityId, r.actorUserId])).toEqual([
      ["import.accepted", good.id, null],
      ["import.rejected", bad.id, null],
    ]);
    expect(rows[0]!.changes).toEqual({
      period: "2026-11",
      datasets: [{ dataset: "marketing_spend", rows: 2 }],
      superseded: [],
    });
    expect(rows[1]!.changes).toEqual({ errorTotal: 7 });
  });
});
