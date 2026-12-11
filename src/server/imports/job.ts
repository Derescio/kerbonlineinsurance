import { z } from "zod";

import { audit } from "#/server/audit/audit";
import { logSafeError } from "#/server/auth/errors";
import { rejectUpload, storeAccepted, uploadForCheck } from "#/server/data/import-rows";
import type { Db, JobRow } from "#/server/data/job-rows";
import { withTx } from "#/server/db/tx";
import type { ImportDataset } from "#/server/db/schema/values";
import type { HandlerResult } from "#/server/jobs/types";
import { getObjectStore } from "#/server/uploads/store";

import { checkFile, type CheckedFile, type ImportProblem } from "./check";
import { readCsv, readWorkbook, UnreadableFile } from "./parse";

// The imports.check job (6.12, decision 18), queued by confirmImportUpload and run straight away.
// It reads the file from R2, checks it whole, then stores or rejects it in one transaction. It
// catches its own failures, so an uploader never waits on the runner's four days of retries: a
// crash rejects the upload at once. A run that dies outright (a timeout) is taken again by the
// retry cron, which finds the upload older than CHECK_STALE_MS and rejects it the same way.

/** A checking upload older than this has lost its check; the list reads it as couldn't check */
export const CHECK_STALE_MS = 15 * 60_000;

export const COULDNT_CHECK = "We couldn’t check this file. Please try again.";

const payloadSchema = z.object({ uploadId: z.uuid() });

const whole = (message: string): ImportProblem => ({
  sheet: null,
  row: null,
  column: null,
  message,
});

async function readAll(objectKey: string): Promise<Uint8Array> {
  const object = await getObjectStore().getStream(objectKey);
  if (!object) throw new Error("The upload's object is missing");
  return new Uint8Array(await new Response(object.body).arrayBuffer());
}

/** The checked file, or its problems; throws only for an unexpected failure */
async function checkUpload(upload: {
  objectKey: string;
  format: "xlsx" | "csv";
  dataset: string | null;
  period: string;
}): Promise<CheckedFile> {
  const bytes = await readAll(upload.objectKey);
  try {
    const sheets = upload.format === "csv" ? [await readCsv(bytes)] : await readWorkbook(bytes);
    return checkFile(sheets, {
      format: upload.format,
      dataset: upload.dataset as ImportDataset | null,
      period: upload.period,
    });
  } catch (error) {
    if (error instanceof UnreadableFile)
      return { ok: false, problems: [whole(error.message)], total: 1 };
    throw error;
  }
}

/** Writes the outcome if the upload is still checking (a second run finds it done and leaves it) */
async function finish(db: Db, uploadId: string, now: Date, checked: CheckedFile): Promise<boolean> {
  return withTx(db, async (tx) => {
    const upload = await uploadForCheck(tx, uploadId, true);
    if (upload?.status !== "checking") return false;
    if (checked.ok) {
      const stored = await storeAccepted(tx, upload, checked.batches, now);
      await audit(tx, {
        actor: null,
        action: "import.accepted",
        entityId: uploadId,
        changes: {
          period: upload.period,
          datasets: stored.batches.map((b) => ({ dataset: b.dataset, rows: b.rows })),
          superseded: stored.superseded,
        },
      });
    } else {
      await rejectUpload(tx, uploadId, checked.problems, checked.total, now);
      await audit(tx, {
        actor: null,
        action: "import.rejected",
        entityId: uploadId,
        changes: { errorTotal: checked.total },
      });
    }
    return true;
  });
}

const couldntCheck: CheckedFile = { ok: false, problems: [whole(COULDNT_CHECK)], total: 1 };

// A function declaration: handlers.ts imports it while the runner may still be loading
export async function importsCheckHandler(
  job: JobRow,
  { db, now }: { db: Db; now: Date },
): Promise<HandlerResult> {
  const { uploadId } = payloadSchema.parse(job.payload);
  const upload = await uploadForCheck(db, uploadId);
  if (!upload) return { skipped: "no upload" };
  if (upload.status !== "checking") return { skipped: "already checked" };
  if (now.getTime() - upload.createdAt.getTime() > CHECK_STALE_MS) {
    await finish(db, uploadId, now, couldntCheck);
    return { skipped: "stale" };
  }

  let checked: CheckedFile;
  try {
    checked = await checkUpload(upload);
  } catch (error) {
    console.error("[imports] check failed:", uploadId, logSafeError(error));
    await finish(db, uploadId, now, couldntCheck);
    return { skipped: "check failed" };
  }
  // Storing can fail for a moment (a lock wait behind another check of the month, a statement
  // timeout): once more, then the upload is rejected rather than left checking for hours
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return (await finish(db, uploadId, now, checked))
        ? undefined
        : { skipped: "already checked" };
    } catch (error) {
      console.error("[imports] store failed:", uploadId, attempt, logSafeError(error));
    }
  }
  await finish(db, uploadId, now, couldntCheck);
  return { skipped: "check failed" };
}
