// The 6.13 endpoint's cursor (decision 10): where a run stands, as base64url JSON. `t` and `i` are
// the last served item's (updated_at, id), the time as UTC text at microseconds so the SQL compare
// loses nothing, the id a row's number or a batch's uuid (the withdrawals feed); `w` is the run's
// watermark so far. Not signed: it only moves a reader through data the key already grants.

export interface PullCursor {
  t: string;
  i: number | string;
  w: string | null;
}

/** UTC ISO 8601 with exactly six fractional digits, as the reads select `updated_at` */
export const MICROS_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** The pattern, and a real time: 31 February would pass the pattern and fail in Postgres */
function isMicrosIso(text: string): boolean {
  if (!MICROS_ISO.test(text)) return false;
  const time = new Date(text);
  return !Number.isNaN(time.getTime()) && time.toISOString().slice(0, 19) === text.slice(0, 19);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function encodeCursor(cursor: PullCursor): string {
  return Buffer.from(JSON.stringify({ t: cursor.t, i: cursor.i, w: cursor.w })).toString(
    "base64url",
  );
}

export function decodeCursor(text: string): PullCursor | null {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { t, i, w } = value as Record<string, unknown>;
  if (typeof t !== "string" || !isMicrosIso(t)) return null;
  const rowId = typeof i === "number" && Number.isSafeInteger(i) && i >= 1;
  if (!rowId && !(typeof i === "string" && UUID.test(i))) return null;
  if (w !== null && (typeof w !== "string" || !isMicrosIso(w))) return null;
  return { t, i: i as number | string, w };
}
