import { describe, expect, it } from "vite-plus/test";

import { decodeCursor, encodeCursor } from "./pipeline-cursor";

// The 6.13 cursor (decision 10): base64url JSON holding the last row's (updated_at, id) at
// microseconds, and the run's watermark so far.

const T = "2026-12-01T02:00:00.123456Z";

describe("cursor", () => {
  it("round trips", () => {
    const cursor = { t: T, i: 42, w: "2026-12-01T02:00:01.000001Z" };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    expect(decodeCursor(encodeCursor({ t: T, i: 1, w: null }))).toEqual({ t: T, i: 1, w: null });
    const batch = { t: T, i: "0193a0c4-0000-7000-8000-000000000001", w: null };
    expect(decodeCursor(encodeCursor(batch))).toEqual(batch);
  });

  it("decodes garbage, wrong types and a millisecond timestamp to null", () => {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    expect(decodeCursor("not-a-cursor!")).toBeNull();
    expect(decodeCursor(enc("text"))).toBeNull();
    expect(decodeCursor(enc({ t: T, i: "42", w: null }))).toBeNull();
    expect(decodeCursor(enc({ t: T, i: 0, w: null }))).toBeNull();
    expect(decodeCursor(enc({ t: T, i: 1.5, w: null }))).toBeNull();
    expect(decodeCursor(enc({ t: T, i: "not-a-uuid", w: null }))).toBeNull();
    expect(decodeCursor(enc({ t: "2026-12-01T02:00:00.123Z", i: 1, w: null }))).toBeNull();
    expect(decodeCursor(enc({ t: T, i: 1, w: "yesterday" }))).toBeNull();
    expect(decodeCursor(enc({ t: T, i: 1 }))).toBeNull();
  });
});
