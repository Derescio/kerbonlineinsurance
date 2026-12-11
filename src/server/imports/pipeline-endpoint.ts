import { logSafeError, RateLimitError } from "#/server/auth/errors";
import {
  logPull,
  pipelineDb,
  readRowsPage,
  readWithdrawalsPage,
  stampCollected,
} from "#/server/data/import-pull-rows";
import { IMPORT_PULL_RULE } from "#/server/data/rate-limit-rules";
import { limit } from "#/server/db/rate-limit";
import type { ImportDataset } from "#/server/db/schema/values";
import { getPipelineKeyHashes } from "#/server/env";

import { DATASETS } from "./datasets";
import { isPipelineAuthorized } from "./pipeline-auth";
import { flattenRow, nextUrl } from "./pipeline-page";
import { OVERLAP_MS, parsePullParams } from "./pipeline-params";

// The 6.13 import endpoint (spec decisions 1–17), shared by its two GET routes: the rows of one
// dataset's ready batches, and the withdrawn and replaced batches. Order: the key (401, not logged,
// so a stranger can't fill the log or spend the pipeline's allowance), the dataset (404, not logged:
// the log only holds real datasets), the rate limit (429), the query (400), then the page. Every
// request past the dataset check writes one `import_pulls` row with its status.

const RATE_KEY = "imports.pull:pipeline";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

const isDataset = (value: string | undefined): value is ImportDataset =>
  value !== undefined && Object.hasOwn(DATASETS, value);

export function pipelineRoute(
  route: "rows" | "withdrawals",
): (ctx: { request: Request; params?: { dataset?: string } }) => Promise<Response> {
  return async ({ request, params }) => {
    if (!isPipelineAuthorized(request.headers.get("authorization"), getPipelineKeyHashes())) {
      return json(401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
    }
    const dataset = route === "rows" ? params?.dataset : undefined;
    if (route === "rows" && !isDataset(dataset)) {
      return json(404, { error: "unknown_dataset" });
    }

    const db = pipelineDb();
    const log = { since: null as Date | null, cursorAt: null as string | null, rowCount: 0 };
    let status = 500;
    try {
      try {
        await limit(RATE_KEY, IMPORT_PULL_RULE);
      } catch (error) {
        if (!(error instanceof RateLimitError)) throw error;
        status = 429;
        return json(
          429,
          { error: "rate_limited" },
          { "Retry-After": String(IMPORT_PULL_RULE.windowSeconds) },
        );
      }

      const url = new URL(request.url);
      const query = parsePullParams(url);
      if (!query.ok) {
        status = 400;
        return json(400, { error: "bad_request", detail: query.detail });
      }
      log.since = query.since;
      log.cursorAt = query.cursor?.t ?? null;
      // A rows cursor names a row's number, a withdrawals cursor a batch's uuid
      if (query.cursor && typeof query.cursor.i !== (route === "rows" ? "number" : "string")) {
        status = 400;
        return json(400, { error: "bad_request", detail: "cursor isn't one this feed gave" });
      }

      const page = {
        after: query.cursor ? { t: query.cursor.t, i: query.cursor.i } : null,
        from: !query.cursor && query.since ? new Date(query.since.getTime() - OVERLAP_MS) : null,
        limit: query.limit,
      };

      let items: { id: number | string; updatedAt: string }[];
      let body: Record<string, unknown>[];
      let more: boolean;
      if (route === "rows") {
        const read = await readRowsPage(db, { ...page, dataset: dataset as ImportDataset });
        const served = read.slice(0, query.limit);
        more = read.length > query.limit;
        await stampCollected(db, served);
        const columns = DATASETS[dataset as ImportDataset].columns;
        items = served;
        body = served.map((row) => flattenRow(columns, row));
      } else {
        const read = await readWithdrawalsPage(db, page);
        const served = read.slice(0, query.limit);
        more = read.length > query.limit;
        items = served;
        body = served.map((batch) => ({
          batch_id: batch.id,
          dataset: batch.dataset,
          period: batch.period,
          status: batch.status,
          changed_at: batch.updatedAt,
        }));
      }

      // Pages come in (updated_at, id) order, so the last item served is the newest so far
      const last = items.at(-1);
      const watermark = last?.updatedAt ?? query.cursor?.w ?? query.sinceText;
      log.rowCount = body.length;
      status = 200;
      return json(200, {
        rows: body,
        next: more && last ? nextUrl(url, { t: last.updatedAt, i: last.id, w: watermark }) : null,
        watermark: more ? null : watermark,
      });
    } catch (error) {
      console.error(`[imports endpoint] ${route}:`, logSafeError(error));
      status = 500;
      return json(500, { error: "failed" });
    } finally {
      try {
        await logPull(db, {
          route,
          dataset: route === "rows" ? (dataset as ImportDataset) : null,
          ...log,
          status,
        });
      } catch (error) {
        console.error(`[imports endpoint] log:`, logSafeError(error));
      }
    }
  };
}
