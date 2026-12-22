import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  REPLY_MAX_AGE_MS,
  issuePass,
  passCookie,
  signReply,
  verifyPass,
  verifyReply,
} from "./signing";

// Signed replies and the guest's bot-check pass (7.2, decisions 8, 9 and 11).

const SECRET_A = "a".repeat(40);
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

beforeEach(() => vi.stubEnv("BETTER_AUTH_SECRET", SECRET_A));
afterEach(() => vi.unstubAllEnvs());

describe("reply signatures", () => {
  it("a reply signed now verifies", async () => {
    const sig = await signReply("An excess is…", NOW);
    expect(await verifyReply("An excess is…", { sig, at: NOW }, NOW + 1000)).toBe(true);
  });

  it("changed text fails", async () => {
    const sig = await signReply("You need to check your schedule.", NOW);
    expect(await verifyReply("You're covered.", { sig, at: NOW }, NOW)).toBe(false);
  });

  it("an at older than 2 hours fails", async () => {
    const sig = await signReply("Hello", NOW);
    expect(await verifyReply("Hello", { sig, at: NOW }, NOW + REPLY_MAX_AGE_MS)).toBe(false);
  });

  it("a moved at fails, so an old reply can't be made young", async () => {
    const sig = await signReply("Hello", NOW);
    expect(await verifyReply("Hello", { sig, at: NOW + 60_000 }, NOW + 60_000)).toBe(false);
  });

  it("a missing or malformed meta fails", async () => {
    for (const meta of [undefined, null, {}, { sig: 1, at: NOW }, { sig: "x" }, "x"]) {
      expect(await verifyReply("Hello", meta, NOW)).toBe(false);
    }
  });

  it("keys differ when BETTER_AUTH_SECRET differs", async () => {
    const sig = await signReply("Hello", NOW);
    vi.stubEnv("BETTER_AUTH_SECRET", "b".repeat(40));
    expect(await verifyReply("Hello", { sig, at: NOW }, NOW)).toBe(false);
  });
});

describe("the bot-check pass", () => {
  it("a fresh pass verifies", async () => {
    expect(await verifyPass(await issuePass(NOW), NOW + 1000)).toBe(true);
  });

  it("an expired, forged or missing pass fails", async () => {
    const pass = await issuePass(NOW);
    expect(await verifyPass(pass, NOW + 7_200_000)).toBe(false);
    const [expiry] = pass.split(".");
    expect(await verifyPass(`${Number(expiry) + 1000}.${pass.split(".")[1]}`, NOW)).toBe(false);
    expect(await verifyPass(undefined, NOW)).toBe(false);
    expect(await verifyPass("nonsense", NOW)).toBe(false);
  });

  it("a pass doesn't verify as a reply signature, and a reply signature doesn't verify as a pass", async () => {
    const expiry = NOW + 7_200_000;
    const replySig = await signReply("", expiry);
    expect(await verifyPass(`${expiry}.${replySig}`, NOW)).toBe(false);

    const pass = await issuePass(NOW);
    const [passExpiry, passSig] = pass.split(".");
    expect(await verifyReply("", { sig: passSig, at: Number(passExpiry) }, NOW)).toBe(false);
  });

  it("passCookie sets HttpOnly, Secure, SameSite=Strict, Path=/api/kerbie and Max-Age=7200", () => {
    expect(passCookie("v")).toBe(
      "kerbie_pass=v; HttpOnly; Secure; SameSite=Strict; Path=/api/kerbie; Max-Age=7200",
    );
  });
});
