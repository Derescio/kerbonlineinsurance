import { decodeCursor, type PullCursor } from "./pipeline-cursor";

// The 6.13 endpoint's query string (decisions 6 and 7). `since` must carry a zone, so a pipeline in
// another time zone can't shift its watermark by hours. The server reads from 5 minutes before it:
// a store transaction stamps its start time and can wait 30 s for its lock, so a row can commit
// behind a watermark already handed out. Silver dedupes on `_row_id`.

export const OVERLAP_MS = 5 * 60_000;
export const DEFAULT_LIMIT = 1000;
export const MAX_LIMIT = 5000;

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

export type PullParams =
  | {
      ok: true;
      since: Date | null;
      /** `since` as given, echoed as the watermark of a run that found nothing */
      sinceText: string | null;
      cursor: PullCursor | null;
      limit: number;
    }
  | { ok: false; detail: string };

export function parsePullParams(url: URL): PullParams {
  const query = url.searchParams;

  let limit = DEFAULT_LIMIT;
  const limitText = query.get("limit");
  if (limitText !== null) {
    if (!/^\d+$/.test(limitText)) return { ok: false, detail: "limit must be a whole number" };
    limit = Number(limitText);
    if (limit < 1 || limit > MAX_LIMIT) {
      return { ok: false, detail: `limit must be between 1 and ${MAX_LIMIT}` };
    }
  }

  const sinceText = query.get("since");
  let since: Date | null = null;
  if (sinceText !== null) {
    since = new Date(sinceText);
    if (!ISO_WITH_ZONE.test(sinceText) || Number.isNaN(since.getTime())) {
      return { ok: false, detail: "since must be an ISO 8601 time with a zone" };
    }
  }

  const cursorText = query.get("cursor");
  let cursor: PullCursor | null = null;
  if (cursorText !== null) {
    cursor = decodeCursor(cursorText);
    if (!cursor) return { ok: false, detail: "cursor isn't one this endpoint gave" };
  }

  return { ok: true, since, sinceText, cursor, limit };
}
