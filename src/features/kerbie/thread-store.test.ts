import type { UIMessage } from "ai";
import { describe, expect, it } from "vite-plus/test";

import { THREAD_KEY, clearThread, loadThread, saveThread } from "./thread-store";

// The thread survives a refresh in the same tab (fix after 7.3): sessionStorage, tagged with who
// it belongs to, so the next person in the tab never sees it.

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, String(value)),
  };
}

const thread: UIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "What’s an excess?" }] },
  {
    id: "a1",
    role: "assistant",
    parts: [{ type: "text", text: "The part you pay." }],
    metadata: { sig: "s".repeat(43), at: 1 },
  },
];

describe("the stored thread", () => {
  it("comes back for the same person", () => {
    const storage = memoryStorage();
    saveThread(storage, "Jane", thread);
    expect(loadThread(storage, "Jane")).toEqual(thread);
  });

  it("is dropped, and deleted, for anyone else", () => {
    const storage = memoryStorage();
    saveThread(storage, "Jane", thread);
    expect(loadThread(storage, null)).toEqual([]);
    expect(storage.getItem(THREAD_KEY)).toBeNull();
  });

  it("a guest's thread isn't shown to a signed-in customer either", () => {
    const storage = memoryStorage();
    saveThread(storage, null, thread);
    expect(loadThread(storage, "Jane")).toEqual([]);
  });

  it("an empty thread removes the key", () => {
    const storage = memoryStorage();
    saveThread(storage, "Jane", thread);
    saveThread(storage, "Jane", []);
    expect(storage.getItem(THREAD_KEY)).toBeNull();
  });

  it("anything unreadable or the wrong shape is an empty thread", () => {
    const storage = memoryStorage();
    for (const bad of [
      "not json",
      "null",
      JSON.stringify({ owner: null, messages: "x" }),
      JSON.stringify({ owner: null, messages: [{ id: "x", role: "system", parts: [] }] }),
      JSON.stringify({ owner: null, messages: [{ id: 1, role: "user", parts: [] }] }),
    ]) {
      storage.setItem(THREAD_KEY, bad);
      expect(loadThread(storage, null)).toEqual([]);
    }
  });

  it("no storage (blocked, private mode) is an empty thread, and saving is a no-op", () => {
    expect(loadThread(null, null)).toEqual([]);
    expect(() => saveThread(null, null, thread)).not.toThrow();
    expect(() => clearThread(null)).not.toThrow();
  });

  it("a storage that throws (full, blocked) never breaks the panel", () => {
    const fail = (): never => {
      throw new Error("blocked or full");
    };
    const throwing: Storage = {
      length: 0,
      clear: fail,
      getItem: fail,
      key: fail,
      removeItem: fail,
      setItem: fail,
    };
    expect(loadThread(throwing, null)).toEqual([]);
    expect(() => saveThread(throwing, null, thread)).not.toThrow();
    expect(() => clearThread(throwing)).not.toThrow();
  });

  it("clearThread removes it", () => {
    const storage = memoryStorage();
    saveThread(storage, null, thread);
    clearThread(storage);
    expect(storage.getItem(THREAD_KEY)).toBeNull();
  });
});
