import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { audit } from "#/server/audit/audit";
import { AuthzError } from "#/server/auth/errors";
import { requirePermission } from "#/server/auth/actor";
import { getDb } from "#/server/db/client";
import { files, importUploads } from "#/server/db/schema";
import { IMPORT_DATASETS, type FileMime } from "#/server/db/schema/values";
import { enqueue } from "#/server/jobs/enqueue";
import { objectKey } from "#/server/uploads/keys";
import { checkUpload, LINK_SECONDS, UPLOAD_COPY } from "#/server/uploads/limits";
import { detectType, MAGIC_BYTES } from "#/server/uploads/magic";
import { getObjectStore } from "#/server/uploads/store";

import { defineWrite, rejected } from "./define";
import { UPLOAD_RULE, type UploadTicket } from "./files";

// Staff spreadsheet imports (6.12): a data uploader's file goes straight to R2 on a signed link,
// as 4.10's uploads do, then confirmImportUpload checks its bytes and queues the imports.check job
// (src/server/imports/job.ts), which checks every row. Only data.upload may use any of it; the
// customer upload writes refuse the data_import kind.

/** The first bytes read from a CSV to check it's UTF-8 text */
const CSV_SNIFF_BYTES = 64 * 1024;

export const CHOOSE_DATASET = "Choose which dataset this CSV holds.";
export const MONTH_OUT_OF_RANGE = "Choose this month or one of the 23 before it.";

const fileName = z.string().trim().min(1).max(200);

const createInput = z.object({
  fileName,
  mime: z.string().max(100),
  sizeBytes: z.number(),
});

export const createImportUpload = defineWrite(
  createInput,
  { limit: { action: "upload.create", rule: UPLOAD_RULE } },
  async (actor, input, tx) => {
    requirePermission(actor, "data.upload");
    const refused = checkUpload("data_import", input.mime, input.sizeBytes);
    if (refused) return rejected(refused);

    const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`);
    const fileId = rows[0]!.id;
    const mime = input.mime as FileMime;
    const key = objectKey("data_import", actor.userId, fileId, mime);
    await tx.insert(files).values({
      id: fileId,
      ownerUserId: actor.userId,
      kind: "data_import",
      status: "pending",
      objectKey: key,
      mime,
      sizeBytes: input.sizeBytes,
    });
    const url = await getObjectStore().presignPut(key, {
      contentType: mime,
      contentLength: input.sizeBytes,
    });
    const ticket: UploadTicket = {
      fileId,
      expiresInSeconds: LINK_SECONDS,
      upload: { url, contentType: mime },
      thumbUpload: null,
    };
    return ticket;
  },
);

/** `YYYY-MM` months an upload may be for: this one and the 23 before it (decision 26), in London */
export function allowedPeriods(now: Date): string[] {
  const [year, month] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
  })
    .format(now)
    .split("-")
    .map(Number) as [number, number];
  return Array.from({ length: 24 }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
}

const confirmInput = z.object({
  fileId: z.uuid(),
  fileName,
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  dataset: z.enum(IMPORT_DATASETS).nullable(),
});

export type ConfirmedImport =
  | { uploadId: string; jobId: number | null }
  /** The file was refused and won't be checked: say why in the dialog */
  | { refused: string };

/** UTF-8 text with no NUL bytes; a character cut off at the end of the sample is fine */
function looksLikeCsv(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
    return true;
  } catch {
    return false;
  }
}

export const confirmImportUpload = defineWrite(
  confirmInput,
  {},
  async (actor, input, tx): Promise<ConfirmedImport> => {
    requirePermission(actor, "data.upload");
    const [file] = await tx
      .select()
      .from(files)
      .where(
        and(
          eq(files.id, input.fileId),
          eq(files.ownerUserId, actor.userId),
          eq(files.kind, "data_import"),
        ),
      )
      .for("update");
    if (!file) throw new AuthzError("NOT_FOUND");

    // A repeat: say where it stands
    if (file.status !== "pending") {
      const [upload] = await tx
        .select({ id: importUploads.id })
        .from(importUploads)
        .where(eq(importUploads.fileId, file.id));
      return upload
        ? { uploadId: upload.id, jobId: null }
        : { refused: UPLOAD_COPY.notSpreadsheet };
    }

    if (!allowedPeriods(new Date()).includes(input.period)) return { refused: MONTH_OUT_OF_RANGE };
    const csv = file.mime === "text/csv";
    if (csv && !input.dataset) return { refused: CHOOSE_DATASET };

    const store = getObjectStore();
    if (!(await store.head(file.objectKey))) return { refused: UPLOAD_COPY.notReceived };
    const sample = await store.readFirstBytes(file.objectKey, csv ? CSV_SNIFF_BYTES : MAGIC_BYTES);
    const matches = csv ? looksLikeCsv(sample) : detectType(sample) === "application/zip";
    if (!matches) {
      await store.delete(file.objectKey);
      await tx
        .update(files)
        .set({ status: "rejected", purgedAt: sql`now()` })
        .where(eq(files.id, file.id));
      return { refused: UPLOAD_COPY.notSpreadsheet };
    }

    await tx
      .update(files)
      .set({ status: "ready", confirmedAt: sql`now()` })
      .where(eq(files.id, file.id));
    const [upload] = await tx
      .insert(importUploads)
      .values({
        fileId: file.id,
        uploadedBy: actor.userId,
        fileName: input.fileName,
        period: input.period,
        format: csv ? "csv" : "xlsx",
        dataset: csv ? input.dataset : null,
      })
      .returning({ id: importUploads.id });
    const uploadId = upload!.id;
    const jobId = await enqueue(tx, {
      type: "imports.check",
      payload: { uploadId },
      idempotencyKey: `imports.check:${uploadId}`,
      runAfter: new Date(),
    });
    await audit(tx, {
      actor,
      action: "import.uploaded",
      entityId: uploadId,
      changes: {
        fileId: file.id,
        period: input.period,
        format: csv ? "csv" : "xlsx",
        dataset: csv ? input.dataset : null,
      },
    });
    return { uploadId, jobId };
  },
);

/**
 * Runs the check straight after confirm commits (waitUntil), with the app's database and deps. A
 * failure to start is left for the retry cron. Imported lazily: the runner imports this module.
 */
export async function runImportCheckSoon(jobId: number): Promise<void> {
  const [{ runJob }, { jobDeps }, { logSafeError }] = await Promise.all([
    import("#/server/jobs/runner"),
    import("#/server/jobs/deps"),
    import("#/server/auth/errors"),
  ]);
  const deps = jobDeps();
  deps.defer(
    runJob(getDb(), jobId, deps).catch((error: unknown) => {
      console.error("[imports] run failed:", jobId, logSafeError(error));
    }),
  );
}
