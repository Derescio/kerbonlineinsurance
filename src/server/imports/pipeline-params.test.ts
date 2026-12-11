import { describe, expect, it } from "vite-plus/test";

import { encodeCursor } from "./pipeline-cursor";
import { DEFAULT_LIMIT, MAX_LIMIT, parsePullParams } from "./pipeline-params";

// The 6.13 query string (decision 6): since, cursor and limit; anything malformed is a 400.

const url = (query: string) => new URL(`https://kerb.test/api/data/v1/imports/withdrawals${query}`);
const CURSOR = { t: "2026-12-01T02:00:00.123456Z", i: 9, w: null };

describe("parsePullParams", () => {
  it("defaults to limit 1000 with no since or cursor", () => {
    expect(DEFAULT_LIMIT).toBe(1000);
    expect(MAX_LIMIT).toBe(5000);
    expect(parsePullParams(url(""))).toEqual({
      ok: true,
      since: null,
      sinceText: null,
      cursor: null,
      limit: 1000,
    });
  });

  it("reads since with a zone, and a limit within bounds", () => {
    const parsed = parsePullParams(url("?since=2026-12-01T02:00:00%2B01:00&limit=5000"));
    expect(parsed).toMatchObject({ ok: true, limit: 5000, sinceText: "2026-12-01T02:00:00+01:00" });
    expect(parsed.ok && parsed.since?.toISOString()).toBe("2026-12-01T01:00:00.000Z");
    expect(parsePullParams(url("?since=2026-12-01T02:00:00.123456Z&limit=1"))).toMatchObject({
      ok: true,
      limit: 1,
    });
  });

  it("refuses limit 0, 5001 and abc", () => {
    for (const limit of ["0", "5001", "abc", "1.5", ""]) {
      expect(parsePullParams(url(`?limit=${limit}`))).toMatchObject({ ok: false });
    }
  });

  it("refuses since without a zone, or not a date", () => {
    for (const since of [
      "2026-12-01",
      "2026-12-01T02:00:00",
      "yesterday",
      "2026-13-01T00:00:00Z",
    ]) {
      expect(parsePullParams(url(`?since=${since}`))).toMatchObject({ ok: false });
    }
  });

  it("refuses a bad cursor", () => {
    expect(parsePullParams(url("?cursor=nope"))).toMatchObject({ ok: false });
  });

  it("keeps a cursor alongside since", () => {
    expect(
      parsePullParams(url(`?since=2026-12-01T00:00:00Z&cursor=${encodeCursor(CURSOR)}`)),
    ).toMatchObject({ ok: true, cursor: CURSOR, sinceText: "2026-12-01T00:00:00Z" });
  });
});
