import type { Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { staffImportTemplate } from "#/server/data/import-reads";
import { IMPORT_DATASETS, type ImportDataset } from "#/server/db/schema/values";

// GET /api/staff/imports/template[?dataset=key] (6.12, decision 15): the workbook, or one dataset's
// CSV, as a download for data.upload staff. Anyone else, or an unknown dataset, gets a plain 404.

const notFound = () => new Response("Not found", { status: 404 });

export async function importTemplateResponse(actor: Actor | null, url: URL): Promise<Response> {
  const asked = url.searchParams.get("dataset");
  if (asked !== null && !(IMPORT_DATASETS as readonly string[]).includes(asked)) return notFound();
  try {
    const template = await staffImportTemplate(actor, {
      dataset: (asked ?? undefined) as ImportDataset | undefined,
    });
    return new Response(template.body as Uint8Array<ArrayBuffer>, {
      headers: {
        "Content-Type": template.contentType,
        "Content-Disposition": `attachment; filename="${template.fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof AuthzError) return notFound();
    throw error;
  }
}
