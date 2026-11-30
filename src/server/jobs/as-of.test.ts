import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { asOfNow, parseAsOf } from "./as-of";

// The asOf test day (6.3e, decision 12): outside production only, carried in the job's payload.

const url = (query: string) => new URL(`http://localhost:3000/api/cron/daily${query}`);

afterEach(() => vi.restoreAllMocks());

describe("parseAsOf", () => {
  it("reads an ISO day and the one policy it tests, outside production", () => {
    expect(parseAsOf(url("?asOf=2027-02-11&policy=KRB-123456"), false)).toEqual({
      asOf: "2027-02-11",
      policy: "KRB-123456",
    });
  });

  it("is ignored in production, with a warning", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseAsOf(url("?asOf=2027-02-11&policy=KRB-123456"), true)).toBeNull();
    expect(warned).toHaveBeenCalledOnce();
  });

  it("needs a policy: a test day never runs across everyone (6.3e, after the first E2E)", () => {
    expect(parseAsOf(url("?asOf=2027-02-11"), false)).toBeNull();
    expect(parseAsOf(url("?asOf=2027-02-11&policy=KRB-12"), false)).toBeNull();
  });

  it("ignores a malformed or impossible day, and none", () => {
    expect(parseAsOf(url("?asOf=2027-2-11&policy=KRB-123456"), false)).toBeNull();
    expect(parseAsOf(url("?asOf=2027-02-30&policy=KRB-123456"), false)).toBeNull();
    expect(parseAsOf(url(""), false)).toBeNull();
  });
});

describe("asOfNow", () => {
  it("is 03:00 UTC on the payload's day", () => {
    expect(asOfNow({ asOf: "2027-02-11" })).toEqual(new Date("2027-02-11T03:00:00Z"));
  });

  it("is null without one", () => {
    expect(asOfNow({})).toBeNull();
    expect(asOfNow(null)).toBeNull();
    expect(asOfNow({ asOf: 7 })).toBeNull();
  });
});
