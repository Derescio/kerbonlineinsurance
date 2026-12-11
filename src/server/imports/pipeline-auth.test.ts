import { describe, expect, it } from "vite-plus/test";

import { hashPipelineKey, isPipelineAuthorized } from "./pipeline-auth";

// The 6.13 pipeline key (decision 1): Vercel holds only hashes of the plain key, and any listed
// hash lets a request in.

const KEY = "the-pipeline-key-for-unit-tests";
const OTHER = "the-next-pipeline-key";

describe("isPipelineAuthorized", () => {
  it("lets the right key in", () => {
    expect(isPipelineAuthorized(`Bearer ${KEY}`, [hashPipelineKey(KEY)])).toBe(true);
  });

  it("lets a key in by the second listed hash", () => {
    expect(
      isPipelineAuthorized(`Bearer ${OTHER}`, [hashPipelineKey(KEY), hashPipelineKey(OTHER)]),
    ).toBe(true);
  });

  it("refuses a wrong key, no header, or a header without Bearer", () => {
    const hashes = [hashPipelineKey(KEY)];
    expect(isPipelineAuthorized(`Bearer ${OTHER}`, hashes)).toBe(false);
    expect(isPipelineAuthorized(null, hashes)).toBe(false);
    expect(isPipelineAuthorized(KEY, hashes)).toBe(false);
    expect(isPipelineAuthorized(`Basic ${KEY}`, hashes)).toBe(false);
  });

  it("refuses everything when no hashes are set", () => {
    expect(isPipelineAuthorized(`Bearer ${KEY}`, [])).toBe(false);
    expect(isPipelineAuthorized("Bearer ", [])).toBe(false);
  });
});

describe("hashPipelineKey", () => {
  it("gives the key's lowercase hex SHA-256", () => {
    expect(hashPipelineKey("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
