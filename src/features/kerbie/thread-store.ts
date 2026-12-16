import type { UIMessage } from "ai";

// The panel's thread survives a refresh in the same tab (Damion, 16 Dec 2026, replacing 7.2's
// decision 20 now that 7.3 stores no threads on the server). sessionStorage only: it's gone when
// the tab closes, and nothing reaches the server. It's tagged with who it belongs to (the
// signed-in first name, or null for a guest), so the next person in the tab never sees it, and
// logging out clears it. Every read and write is guarded: blocked or full storage just means no
// stored thread. What gets sent back is still checked by the server (signatures, the 2-hour cutoff).

export const THREAD_KEY = "kerbie:thread";

interface Stored {
  owner: string | null;
  messages: UIMessage[];
}

/** The tab's sessionStorage, or null where it's blocked or there's no window */
export function tabStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isMessage(value: unknown): value is UIMessage {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Record<string, unknown>;
  return (
    typeof m.id === "string" &&
    (m.role === "user" || m.role === "assistant") &&
    Array.isArray(m.parts)
  );
}

/** The stored thread if it's this person's; anyone else's is deleted */
export function loadThread(storage: Storage | null, owner: string | null): UIMessage[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(THREAD_KEY);
    if (raw === null) return [];
    const stored = JSON.parse(raw) as Partial<Stored> | null;
    if (
      stored &&
      stored.owner === owner &&
      Array.isArray(stored.messages) &&
      stored.messages.every(isMessage)
    ) {
      return stored.messages;
    }
    storage.removeItem(THREAD_KEY);
  } catch {
    clearThread(storage);
  }
  return [];
}

export function saveThread(
  storage: Storage | null,
  owner: string | null,
  messages: UIMessage[],
): void {
  if (!storage) return;
  try {
    if (messages.length === 0) storage.removeItem(THREAD_KEY);
    else storage.setItem(THREAD_KEY, JSON.stringify({ owner, messages } satisfies Stored));
  } catch {
    // Full or blocked: the thread just won't survive a refresh
  }
}

export function clearThread(storage: Storage | null = tabStorage()): void {
  try {
    storage?.removeItem(THREAD_KEY);
  } catch {
    // Blocked: nothing was stored
  }
}
