import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { AuthzError } from "#/server/auth/errors";
import { actorMiddleware } from "#/server/auth/middleware";
import type { FileLink, UploadTicket } from "#/server/data/files";
import type { ConfirmedImport } from "#/server/data/imports";
import type { ImportDataset } from "#/server/db/schema/values";

import type { ImportCursor, ImportPage, ImportUploadDetail, ReadyDataset } from "./types";

// The imports page's server functions (6.12). Server modules are imported inside the handlers, so
// none reaches the browser bundle; only the route imports this file, never a shared component.

const noStore = () => setResponseHeader("Cache-Control", "private, no-store");

async function orNotFound<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AuthzError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")) {
      throw notFound();
    }
    throw error;
  }
}

export const staffListImportsFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { dataset?: ImportDataset; cursor?: ImportCursor }) => input)
  .handler(async ({ context, data }): Promise<ImportPage> => {
    noStore();
    const { staffListImports } = await import("#/server/data/import-reads");
    return orNotFound(() => staffListImports(context.actor, data));
  });

export const staffGetImportUploadFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { uploadId: string }) => ({ uploadId: String(input?.uploadId ?? "") }))
  .handler(async ({ context, data }): Promise<ImportUploadDetail> => {
    noStore();
    const { staffGetImportUpload } = await import("#/server/data/import-reads");
    return orNotFound(() => staffGetImportUpload(context.actor, data));
  });

export const staffImportsReadyForFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { period: string; dataset?: ImportDataset }) => input)
  .handler(async ({ context, data }): Promise<ReadyDataset[]> => {
    noStore();
    const { staffImportsReadyFor } = await import("#/server/data/import-reads");
    return orNotFound(() => staffImportsReadyFor(context.actor, data));
  });

export const staffImportFileUrlFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .validator((input: { fileId: string }) => ({ fileId: String(input?.fileId ?? "") }))
  .handler(async ({ context, data }): Promise<FileLink> => {
    noStore();
    const { staffImportFileUrl } = await import("#/server/data/import-reads");
    return orNotFound(() => staffImportFileUrl(context.actor, data));
  });

export const staffWithdrawImportBatchFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(
    (data: { input: { batchId: string; seenUpdatedAt: string }; idempotencyKey: string }) => data,
  )
  .handler(async ({ context, data }): Promise<WriteResult<{ batchId: string }>> => {
    noStore();
    const { staffWithdrawImportBatch } = await import("#/server/data/import-reads");
    return staffWithdrawImportBatch(context.actor, data, { headers: getRequestHeaders() });
  });

export const createImportUploadFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((input: { fileName: string; mime: string; sizeBytes: number }) => input)
  .handler(async ({ context, data }): Promise<WriteResult<UploadTicket>> => {
    noStore();
    const { createImportUpload } = await import("#/server/data/imports");
    return createImportUpload(context.actor, { input: data }, { headers: getRequestHeaders() });
  });

/** Confirms the upload, then starts its check once that has committed */
export const confirmImportUploadFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator(
    (input: { fileId: string; fileName: string; period: string; dataset: ImportDataset | null }) =>
      input,
  )
  .handler(async ({ context, data }): Promise<WriteResult<ConfirmedImport>> => {
    noStore();
    const [{ confirmImportUpload }, { runImportCheckSoon }] = await Promise.all([
      import("#/server/data/imports"),
      import("#/server/data/import-rows"),
    ]);
    const result = await confirmImportUpload(
      context.actor,
      { input: data },
      { headers: getRequestHeaders() },
    );
    if (result.ok && "jobId" in result.data && result.data.jobId !== null) {
      await runImportCheckSoon(result.data.jobId);
    }
    return result;
  });
