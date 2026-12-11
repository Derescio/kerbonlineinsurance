import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveActor, type Actor } from "#/server/auth/actor";
import { AuthzError, type AuthzCode } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, importBatches } from "#/server/db/schema";
import { XLSX_MIME, type ImportDataset, type StaffRole } from "#/server/db/schema/values";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env } from "#/test/auth";
import { getOwnerDb, truncateAll } from "#/test/db";
import { makeFile, makeImportBatch, makeImportUpload, makeStaff } from "#/test/factories";

import {
  BATCH_CHANGED,
  staffGetImportUpload,
  staffImportFileUrl,
  staffImportsReadyFor,
  staffImportTemplate,
  staffListImports,
  staffWithdrawImportBatch,
} from "./import-reads";
import { importTemplateResponse } from "#/server/imports/template-response";

// Staff imports' reads and withdraw (6.12, decisions 20–28): the list, one upload, the replace
// warning, withdrawing a batch, the original file and the templates.

const MINUTE = 60_000;
const headers = new Headers();

const actorOf = async (userId: string) =>
  (await resolveActor(getDb(), userId, { twoFactorVerifiedAt: new Date() }))!;

async function uploader(roles: StaffRole[] = ["data_uploader"]) {
  const staff = await makeStaff({ roles, displayName: "Nadia Brooks" });
  return actorOf(staff.userId);
}

async function codeOf(call: Promise<unknown>): Promise<AuthzCode | null> {
  try {
    await call;
    return null;
  } catch (error) {
    if (error instanceof AuthzError) return error.code;
    throw error;
  }
}

/** An accepted upload made `minutesAgo`, with a ready 52-row batch per dataset */
async function accepted(
  uploadedBy: string,
  minutesAgo: number,
  datasets: ImportDataset[] = ["marketing_spend"],
  period = "2026-11",
) {
  const createdAt = new Date(Date.now() - minutesAgo * MINUTE);
  const upload = await makeImportUpload({ uploadedBy, status: "accepted", period, createdAt });
  const batches = [];
  for (const dataset of datasets) {
    batches.push(
      await makeImportBatch({ uploadId: upload.id, dataset, period, rowCount: 52, createdAt }),
    );
  }
  return { upload, batches };
}

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
  setObjectStore(new MemoryObjectStore());
});
afterEach(() => {
  setObjectStore(null);
  vi.unstubAllEnvs();
});

describe("staffListImports", () => {
  it("lists uploads newest first with their dataset lines and uploader", async () => {
    const actor = await uploader();
    const older = await accepted(actor.userId, 10, ["marketing_spend", "email_campaigns"]);
    const newer = await makeImportUpload({ uploadedBy: actor.userId, status: "checking" });
    const page = await staffListImports(actor, {});
    expect(page.next).toBeNull();
    expect(page.uploads.map((u) => [u.id, u.status, u.uploadedBy])).toEqual([
      [newer.id, "checking", "Nadia Brooks"],
      [older.upload.id, "accepted", "Nadia Brooks"],
    ]);
    expect(page.uploads[1]!.batches.map((b) => [b.dataset, b.rows, b.status])).toEqual([
      ["email_campaigns", 52, "ready"],
      ["marketing_spend", 52, "ready"],
    ]);
    expect(page.uploads[1]).toMatchObject({
      period: "2026-11",
      format: "xlsx",
      fileName: "kerb-marketing-2026-11.xlsx",
      problemTotal: null,
    });
  });

  it("loses no upload at a page break inside one millisecond", async () => {
    const actor = await uploader();
    for (let i = 0; i < 21; i++) {
      await makeImportUpload({ uploadedBy: actor.userId, status: "accepted" });
    }
    // All 21 in the same millisecond, apart by microseconds, as Postgres keeps them
    await getOwnerDb().execute(
      sql`update import_uploads set created_at = '2026-11-01T12:00:00.123Z'::timestamptz
            + (floor(random() * 900) + 1) * interval '1 microsecond'`,
    );
    const first = await staffListImports(actor, {});
    const second = await staffListImports(actor, { cursor: first.next! });
    const ids = [...first.uploads, ...second.uploads].map((u) => u.id);
    expect(new Set(ids).size).toBe(21);
  });

  it("pages newest first with an exact cursor", async () => {
    const actor = await uploader();
    for (let i = 0; i < 23; i++) {
      await makeImportUpload({
        uploadedBy: actor.userId,
        status: "accepted",
        createdAt: new Date(Date.now() - i * MINUTE),
      });
    }
    const first = await staffListImports(actor, {});
    expect(first.uploads).toHaveLength(20);
    const second = await staffListImports(actor, { cursor: first.next! });
    expect(second.uploads).toHaveLength(3);
    expect(second.next).toBeNull();
    const ids = [...first.uploads, ...second.uploads].map((u) => u.id);
    expect(new Set(ids).size).toBe(23);
  });

  it("shows only a dataset's lines when filtered", async () => {
    const actor = await uploader();
    const both = await accepted(actor.userId, 5, ["marketing_spend", "comparison_site_fees"]);
    await accepted(actor.userId, 4, ["email_campaigns"], "2026-10");
    const page = await staffListImports(actor, { dataset: "comparison_site_fees" });
    expect(page.uploads.map((u) => u.id)).toEqual([both.upload.id]);
    expect(page.uploads[0]!.batches.map((b) => b.dataset)).toEqual(["comparison_site_fees"]);
  });

  it("reads a checking upload older than 15 minutes as couldn’t check", async () => {
    const actor = await uploader();
    await makeImportUpload({
      uploadedBy: actor.userId,
      status: "checking",
      createdAt: new Date(Date.now() - 16 * MINUTE),
    });
    const [upload] = (await staffListImports(actor, {})).uploads;
    expect(upload!.status).toBe("couldnt_check");
  });

  it("reads a rejected upload with the total of its problems", async () => {
    const actor = await uploader();
    await makeImportUpload({
      uploadedBy: actor.userId,
      status: "rejected",
      errors: [{ sheet: "marketing_spend", row: 14, column: "spend_pence", message: "x" }],
      errorTotal: 3,
    });
    const [upload] = (await staffListImports(actor, {})).uploads;
    expect(upload).toMatchObject({ status: "rejected", problemTotal: 3, batches: [] });
  });

  it("names the upload that replaced a line, and who withdrew one", async () => {
    const actor = await uploader();
    const old = await accepted(actor.userId, 60, ["marketing_spend", "email_campaigns"]);
    const replacement = await accepted(actor.userId, 5, ["comparison_site_fees"]);
    const spend = old.batches.find((b) => b.dataset === "marketing_spend")!;
    await getDb()
      .update(importBatches)
      .set({ status: "superseded", supersededBy: replacement.batches[0]!.id })
      .where(eq(importBatches.id, spend.id));
    const email = old.batches.find((b) => b.dataset === "email_campaigns")!;
    await getDb()
      .update(importBatches)
      .set({ status: "withdrawn", withdrawnBy: actor.userId, withdrawnAt: new Date() })
      .where(eq(importBatches.id, email.id));
    const page = await staffListImports(actor, {});
    const lines = page.uploads.find((u) => u.id === old.upload.id)!.batches;
    expect(lines.find((b) => b.dataset === "marketing_spend")).toMatchObject({
      status: "superseded",
      replacedByUploadAt: replacement.upload.createdAt.toISOString(),
    });
    expect(lines.find((b) => b.dataset === "email_campaigns")).toMatchObject({
      status: "withdrawn",
      withdrawnBy: "Nadia Brooks",
    });
  });

  it("gives the collection time once the pipeline has collected a batch", async () => {
    const actor = await uploader();
    const { batches } = await accepted(actor.userId, 5);
    const collectedAt = new Date("2026-12-06T02:00:00Z");
    await getDb()
      .update(importBatches)
      .set({ collectedAt })
      .where(eq(importBatches.id, batches[0]!.id));
    const [upload] = (await staffListImports(actor, {})).uploads;
    expect(upload!.batches[0]!.collectedAt).toBe(collectedAt.toISOString());
  });
});

describe("staffGetImportUpload", () => {
  it("gives one upload with its problems", async () => {
    const actor = await uploader();
    const problems = [{ sheet: "email_campaigns", row: 9, column: "campaign", message: "bad" }];
    const upload = await makeImportUpload({
      uploadedBy: actor.userId,
      status: "rejected",
      errors: problems,
      errorTotal: 1,
    });
    const view = await staffGetImportUpload(actor, { uploadId: upload.id });
    expect(view).toMatchObject({ id: upload.id, status: "rejected", problems });
  });

  it("is NOT_FOUND for an unknown upload", async () => {
    const actor = await uploader();
    expect(await codeOf(staffGetImportUpload(actor, { uploadId: randomUUID() }))).toBe("NOT_FOUND");
  });
});

describe("staffImportsReadyFor", () => {
  it("lists the month's ready datasets, for one dataset or all", async () => {
    const actor = await uploader();
    const { upload } = await accepted(actor.userId, 5, ["marketing_spend", "email_campaigns"]);
    await accepted(actor.userId, 5, ["comparison_site_fees"], "2026-10");
    const uploadedAt = upload.createdAt.toISOString();
    expect(await staffImportsReadyFor(actor, { period: "2026-11" })).toEqual([
      { dataset: "email_campaigns", rows: 52, uploadedAt },
      { dataset: "marketing_spend", rows: 52, uploadedAt },
    ]);
    expect(
      await staffImportsReadyFor(actor, { period: "2026-11", dataset: "marketing_spend" }),
    ).toHaveLength(1);
  });
});

const withdraw = (actor: Actor, batchId: string, seenUpdatedAt: string) =>
  staffWithdrawImportBatch(
    actor,
    { input: { batchId, seenUpdatedAt }, idempotencyKey: randomUUID() },
    { headers },
  );

describe("staffWithdrawImportBatch", () => {
  it("withdraws a ready batch and audits it", async () => {
    const actor = await uploader();
    const { batches } = await accepted(actor.userId, 5);
    const batch = batches[0]!;
    const result = await withdraw(actor, batch.id, batch.updatedAt.toISOString());
    expect(result.ok).toBe(true);
    const [row] = await getDb().select().from(importBatches).where(eq(importBatches.id, batch.id));
    expect(row).toMatchObject({ status: "withdrawn", withdrawnBy: actor.userId });
    const [entry] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "import.withdrawn"));
    expect(entry).toMatchObject({
      entityType: "import_batch",
      entityId: batch.id,
      changes: { dataset: "marketing_spend", period: "2026-11", rows: 52 },
    });
  });

  it("refuses a batch a newer upload just replaced, and audits nothing", async () => {
    const actor = await uploader();
    const { batches } = await accepted(actor.userId, 5);
    const seen = batches[0]!.updatedAt.toISOString();
    const replacement = await accepted(actor.userId, 1, ["email_campaigns"]);
    await getDb()
      .update(importBatches)
      .set({ status: "superseded", supersededBy: replacement.batches[0]!.id })
      .where(eq(importBatches.id, batches[0]!.id));
    const result = await withdraw(actor, batches[0]!.id, seen);
    expect(!result.ok && result.error.message).toBe(BATCH_CHANGED);
    const audited = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "import.withdrawn"));
    expect(audited).toEqual([]);
  });

  it("lets only data.upload withdraw", async () => {
    const actor = await uploader();
    const { batches } = await accepted(actor.userId, 5);
    const handler = await uploader(["claims_handler"]);
    expect(
      await codeOf(withdraw(handler, batches[0]!.id, batches[0]!.updatedAt.toISOString())),
    ).toBe("FORBIDDEN");
  });
});

describe("staffImportFileUrl", () => {
  it("signs a link to an import's original and audits file.viewed", async () => {
    const actor = await uploader();
    const { upload } = await accepted(actor.userId, 5);
    const link = await staffImportFileUrl(await uploader(["admin"]), { fileId: upload.fileId });
    expect(link.url).toMatch(/^memory:\/\/get\/data_import\//);
    const [entry] = await getDb().select().from(auditLog).where(eq(auditLog.action, "file.viewed"));
    expect(entry).toMatchObject({ entityType: "file", entityId: upload.fileId });
  });

  it("refuses a claim file", async () => {
    const actor = await uploader();
    const claimFile = await makeFile();
    expect(await codeOf(staffImportFileUrl(actor, { fileId: claimFile.id }))).toBe("NOT_FOUND");
  });
});

describe("staffImportTemplate", () => {
  it("gives the workbook, or one dataset's CSV", async () => {
    const actor = await uploader();
    const book = await staffImportTemplate(actor, {});
    expect(book).toMatchObject({ fileName: "kerb-import-template.xlsx", contentType: XLSX_MIME });
    expect(Array.from(book.body.subarray(0, 2))).toEqual([0x50, 0x4b]);
    const csv = await staffImportTemplate(actor, { dataset: "email_campaigns" });
    expect(csv).toMatchObject({
      fileName: "email_campaigns-template.csv",
      contentType: "text/csv; charset=utf-8",
    });
    expect(new TextDecoder().decode(csv.body)).toBe(
      "send_date,campaign,product,sent,delivered,opened,clicked,unsubscribed,cost_pence\r\n",
    );
  });

  it("refuses a claims handler", async () => {
    expect(await codeOf(staffImportTemplate(await uploader(["claims_handler"]), {}))).toBe(
      "FORBIDDEN",
    );
  });
});

describe("importTemplateResponse", () => {
  const url = (query = "") => new URL(`https://kerb.example/api/staff/imports/template${query}`);

  it("serves the workbook and a CSV to an uploader, not cached", async () => {
    const actor = await uploader();
    const book = await importTemplateResponse(actor, url());
    expect(book.status).toBe(200);
    expect(book.headers.get("Content-Disposition")).toBe(
      'attachment; filename="kerb-import-template.xlsx"',
    );
    expect(book.headers.get("Cache-Control")).toBe("private, no-store");
    const csv = await importTemplateResponse(actor, url("?dataset=marketing_spend"));
    expect(await csv.text()).toBe(
      "week,channel,platform,campaign,spend_pence,impressions,clicks\r\n",
    );
  });

  it("404s for a handler, a guest and an unknown dataset", async () => {
    expect((await importTemplateResponse(await uploader(["claims_handler"]), url())).status).toBe(
      404,
    );
    expect((await importTemplateResponse(null, url())).status).toBe(404);
    expect((await importTemplateResponse(await uploader(), url("?dataset=nope"))).status).toBe(404);
  });
});
