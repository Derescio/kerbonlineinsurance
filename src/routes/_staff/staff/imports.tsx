import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";

import { xhrPut } from "#/features/uploads/client";
import { ImportsPage } from "#/features/staff/imports/ImportsPage";
import { NoImportAccess } from "#/features/staff/imports/NoImportAccess";
import {
  confirmImportUploadFn,
  createImportUploadFn,
  staffGetImportUploadFn,
  staffImportFileUrlFn,
  staffImportsReadyForFn,
  staffListImportsFn,
  staffWithdrawImportBatchFn,
} from "#/features/staff/imports/server";
import type { ImportActions, ImportSearch } from "#/features/staff/imports/types";
import { IMPORT_DATASETS, XLSX_MIME, type ImportDataset } from "#/server/db/schema/values";
import { UPLOAD_COPY } from "#/server/uploads/limits";

// Staff spreadsheet imports (6.12, decisions 25–28). The dataset filter and the page's cursor live
// in the URL; anything else there is dropped. Staff without data.upload get the no-access card.

function parseSearch(raw: Record<string, unknown>): ImportSearch {
  const out: ImportSearch = {};
  if (
    typeof raw.dataset === "string" &&
    (IMPORT_DATASETS as readonly string[]).includes(raw.dataset)
  ) {
    out.dataset = raw.dataset as ImportDataset;
  }
  if (typeof raw.cursor === "string" && /^[^~]+~[0-9a-f-]{36}$/.test(raw.cursor)) {
    out.cursor = raw.cursor;
  }
  return out;
}

function cursorOf(search: ImportSearch) {
  if (!search.cursor) return undefined;
  const [createdAt, id] = search.cursor.split("~") as [string, string];
  return { createdAt, id };
}

export const Route = createFileRoute("/_staff/staff/imports")({
  validateSearch: parseSearch,
  loaderDeps: ({ search }) => ({ search }),
  loader: async ({ context, deps: { search } }) => {
    if (!context.staffConsole.nav.imports) return { noAccess: true as const };
    const page = await staffListImportsFn({
      data: { dataset: search.dataset, cursor: cursorOf(search) },
    });
    return { noAccess: false as const, page, now: Date.now() };
  },
  head: () => ({ meta: [{ title: "Imports · Kerb ops" }] }),
  component: ImportsRoute,
});

/** The browser half of an upload: create, PUT straight to R2, confirm (which starts the check) */
const upload: ImportActions["upload"] = async (file, period, dataset, onProgress) => {
  const name = file.name.toLowerCase();
  const mime = name.endsWith(".xlsx") ? XLSX_MIME : name.endsWith(".csv") ? "text/csv" : null;
  if (!mime) return { error: UPLOAD_COPY.notSpreadsheet };
  const created = await createImportUploadFn({
    data: { fileName: file.name, mime, sizeBytes: file.size },
  });
  if (!created.ok) return { error: created.error.message };
  try {
    await xhrPut(created.data.upload.url, file, mime, (sent) => onProgress(sent / file.size));
  } catch {
    return { error: UPLOAD_COPY.uploadFailed };
  }
  const confirmed = await confirmImportUploadFn({
    data: { fileId: created.data.fileId, fileName: file.name, period, dataset },
  });
  if (!confirmed.ok) return { error: confirmed.error.message };
  return "refused" in confirmed.data
    ? { error: confirmed.data.refused }
    : { uploadId: confirmed.data.uploadId };
};

const actions: ImportActions = {
  get: (uploadId) => staffGetImportUploadFn({ data: { uploadId } }),
  readyFor: (period, dataset) => staffImportsReadyForFn({ data: { period, dataset } }),
  withdraw: async (batchId, seenUpdatedAt) => {
    const result = await staffWithdrawImportBatchFn({
      data: { input: { batchId, seenUpdatedAt }, idempotencyKey: crypto.randomUUID() },
    });
    return result.ok ? { ok: true } : { ok: false, message: result.error.message };
  },
  fileUrl: async (fileId) => (await staffImportFileUrlFn({ data: { fileId } })).url,
  upload,
};

function ImportsRoute() {
  const loaded = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  if (loaded.noAccess) return <NoImportAccess />;
  return (
    <ImportsPage
      search={search}
      page={loaded.page}
      actions={actions}
      now={loaded.now}
      onNavigate={(next) => void navigate({ to: "/staff/imports", search: next })}
      onChanged={() => void router.invalidate()}
    />
  );
}
