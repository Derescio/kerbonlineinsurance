import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { THREAD_KEY } from "#/features/kerbie/thread-store";

import { LOG_OUT_FAILED, logOutHome } from "./log-out";

// Logging out also clears Kerbie's stored thread in the tab (16 Dec 2026), so the next person at
// the computer never sees it. A failed log-out leaves it: the session, and its owner, are still there.

const signOut = vi.hoisted(() => vi.fn());
vi.mock("./auth-client", () => ({ authClient: { signOut } }));
vi.mock("#/lib/leave", () => ({ leaveTo: vi.fn() }));

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  store.set(THREAD_KEY, JSON.stringify({ owner: "Jane", messages: [] }));
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  signOut.mockReset();
});

describe("logOutHome", () => {
  it("clears Kerbie's thread once the session has ended", async () => {
    signOut.mockResolvedValue({ error: null });
    expect(await logOutHome()).toBeNull();
    expect(store.has(THREAD_KEY)).toBe(false);
  });

  it("a failed log-out keeps it", async () => {
    signOut.mockResolvedValue({ error: { message: "nope" } });
    expect(await logOutHome()).toBe(LOG_OUT_FAILED);
    expect(store.has(THREAD_KEY)).toBe(true);
  });
});
