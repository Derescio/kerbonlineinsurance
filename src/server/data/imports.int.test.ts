import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveActor, type Actor } from "#/server/auth/actor";
import { AuthzError, type AuthzCode } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, files, importUploads, jobs } from "#/server/db/schema";
import { XLSX_MIME } from "#/server/db/schema/values";
import { UPLOAD_COPY } from "#/server/uploads/limits";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeClaim, makeCustomer, makeStaff } from "#/test/factories";
import { importCsv, importWorkbook } from "#/test/imports";

import { createUpload } from "./files";
import { confirmImportUpload, createImportUpload } from "./imports";

// Staff imports' upload writes (6.12, decisions 1, 2, 16 and 17): who may upload, the byte check,
// and the checking upload with its queued job.

let store: MemoryObjectStore;
const headers = new Headers();

const actorOf = async (userId: string) =>
  (await resolveActor(getDb(), userId, { twoFactorVerifiedAt: new Date() }))!;

async function uploader(
  roles: ("data_uploader" | "admin" | "claims_handler")[] = ["data_uploader"],
) {
  const staff = await makeStaff({ roles, displayName: "Nadia Brooks" });
  return actorOf(staff.userId);
}

const create = (
  actor: Actor | null,
  input: { fileName?: string; mime?: string; sizeBytes?: number } = {},
) =>
  createImportUpload(
    actor,
    {
      input: {
        fileName: "kerb-marketing-2026-11.xlsx",
        mime: XLSX_MIME,
        sizeBytes: 9000,
        ...input,
      },
    },
    { headers },
  );

const confirm = (
  actor: Actor | null,
  input: { fileId: string; fileName?: string; period?: string; dataset?: string | null },
) =>
  confirmImportUpload(
    actor,
    {
      input: {
        fileName: "kerb-marketing-2026-11.xlsx",
        period: "2026-11",
        dataset: null,
        ...input,
      },
    },
    { headers },
  );

async function codeOf(call: Promise<unknown>): Promise<AuthzCode | null> {
  try {
    await call;
    return null;
  } catch (error) {
    if (error instanceof AuthzError) return error.code;
    throw error;
  }
}

/** Creates the upload and puts `bytes` where the browser would have */
async function uploaded(actor: Actor, bytes: Uint8Array, mime = XLSX_MIME) {
  const ticket = await create(actor, { mime, sizeBytes: bytes.length });
  if (!ticket.ok) throw new Error(ticket.error.message);
  const [file] = await getDb().select().from(files).where(eq(files.id, ticket.data.fileId));
  store.put(file!.objectKey, bytes, mime);
  return ticket.data.fileId;
}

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

describe("createImportUpload", () => {
  it("lets only data.upload create an upload", async () => {
    const customer = await makeCustomer();
    expect(await codeOf(create(await actorOf(customer.userId)))).toBe("FORBIDDEN");
    expect(await codeOf(create(await uploader(["claims_handler"])))).toBe("FORBIDDEN");
    expect((await create(await uploader(["admin"]))).ok).toBe(true);
  });

  it("writes a pending data_import file with no parent and signs its link", async () => {
    const actor = await uploader();
    const result = await create(actor);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { fileId, upload, thumbUpload } = result.data;
    expect(upload).toEqual({
      url: `memory://put/data_import/${actor.userId}/${fileId}.xlsx`,
      contentType: XLSX_MIME,
    });
    expect(thumbUpload).toBeNull();
    const [file] = await getDb().select().from(files).where(eq(files.id, fileId));
    expect(file).toMatchObject({
      kind: "data_import",
      status: "pending",
      claimId: null,
      reviewId: null,
      ownerUserId: actor.userId,
    });
  });

  it("refuses a file over 10 MB or of another type", async () => {
    const actor = await uploader();
    const big = await create(actor, { sizeBytes: 10 * 1024 * 1024 + 1 });
    expect(!big.ok && big.error.message).toBe(UPLOAD_COPY.tooBig);
    const pdf = await create(actor, { mime: "application/pdf" });
    expect(!pdf.ok && pdf.error.message).toBe(UPLOAD_COPY.notSpreadsheet);
  });

  it("keeps the customer upload away from data_import, and staff away from claim photos", async () => {
    const customer = await makeCustomer();
    const claim = await makeClaim({ customerId: customer.id });
    const asCustomer = await actorOf(customer.userId);
    const input = { kind: "data_import", parentId: claim.id, mime: XLSX_MIME, sizeBytes: 9000 };
    expect(await codeOf(createUpload(asCustomer, { input: input as never }, { headers }))).toBe(
      "NOT_FOUND",
    );
    expect(
      await codeOf(
        createImportUpload(
          asCustomer,
          { input: { fileName: "a.png", mime: "image/webp", sizeBytes: 9 } },
          { headers },
        ),
      ),
    ).toBe("FORBIDDEN");
  });
});

describe("confirmImportUpload", () => {
  it("writes a checking upload and queues its check", async () => {
    const actor = await uploader();
    const fileId = await uploaded(actor, await importWorkbook());
    const result = await confirm(actor, { fileId });
    if (!result.ok || "refused" in result.data) throw new Error("not confirmed");
    const [upload] = await getDb()
      .select()
      .from(importUploads)
      .where(eq(importUploads.id, result.data.uploadId));
    expect(upload).toMatchObject({
      fileId,
      uploadedBy: actor.userId,
      fileName: "kerb-marketing-2026-11.xlsx",
      period: "2026-11",
      format: "xlsx",
      dataset: null,
      status: "checking",
    });
    const [job] = await getDb().select().from(jobs).where(eq(jobs.id, result.data.jobId!));
    expect(job).toMatchObject({
      type: "imports.check",
      payload: { uploadId: result.data.uploadId },
      idempotencyKey: `imports.check:${result.data.uploadId}`,
    });
    const [file] = await getDb().select().from(files).where(eq(files.id, fileId));
    expect(file!.status).toBe("ready");
  });

  it("writes the CSV's dataset and audits the upload", async () => {
    const actor = await uploader();
    const fileId = await uploaded(actor, importCsv("email_campaigns"), "text/csv");
    const result = await confirm(actor, {
      fileId,
      fileName: "email-nov.csv",
      dataset: "email_campaigns",
    });
    if (!result.ok || "refused" in result.data) throw new Error("not confirmed");
    const [upload] = await getDb()
      .select()
      .from(importUploads)
      .where(eq(importUploads.id, result.data.uploadId));
    expect(upload).toMatchObject({ format: "csv", dataset: "email_campaigns" });
    const [row] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "import.uploaded"));
    expect(row).toMatchObject({
      entityType: "import_upload",
      entityId: result.data.uploadId,
      actorUserId: actor.userId,
    });
  });

  it("needs a dataset for a CSV", async () => {
    const actor = await uploader();
    const fileId = await uploaded(actor, importCsv("email_campaigns"), "text/csv");
    const result = await confirm(actor, { fileId, dataset: null });
    expect(result.ok && result.data).toEqual({ refused: "Choose which dataset this CSV holds." });
  });

  it("refuses bytes that are neither xlsx nor UTF-8 CSV, and deletes them", async () => {
    const actor = await uploader();
    const exe = new TextEncoder().encode("MZ\x90\0\x03\0\0\0\x04\0\0\0");
    const fileId = await uploaded(actor, exe);
    const result = await confirm(actor, { fileId });
    expect(result.ok && result.data).toEqual({ refused: UPLOAD_COPY.notSpreadsheet });
    const [file] = await getDb().select().from(files).where(eq(files.id, fileId));
    expect(file!.status).toBe("rejected");
    expect(store.has(file!.objectKey)).toBe(false);
    expect(await getDb().select().from(importUploads)).toEqual([]);

    const latin1 = new Uint8Array([0x77, 0x65, 0x65, 0x6b, 0x0a, 0xa3, 0x31, 0x0a]);
    const csvId = await uploaded(actor, latin1, "text/csv");
    const csv = await confirm(actor, { fileId: csvId, dataset: "marketing_spend" });
    expect(csv.ok && csv.data).toEqual({ refused: UPLOAD_COPY.notSpreadsheet });

    const nul = new TextEncoder().encode("week\0,channel\r\n");
    const nulId = await uploaded(actor, nul, "text/csv");
    const withNul = await confirm(actor, { fileId: nulId, dataset: "marketing_spend" });
    expect(withNul.ok && withNul.data).toEqual({ refused: UPLOAD_COPY.notSpreadsheet });
  });

  it("is NOT_FOUND for someone else's file", async () => {
    const actor = await uploader();
    const fileId = await uploaded(actor, await importWorkbook());
    expect(await codeOf(confirm(await uploader(["admin"]), { fileId }))).toBe("NOT_FOUND");
  });
});
