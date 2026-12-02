import { useRef, useState } from "react";

import type { MessageView } from "#/server/data/claims";

import type { SendMessageResult } from "./server";

// The claim page's thread (6.6, decision 8). A message shows as soon as Send is pressed, dimmed
// with "Sending…". Its idempotency key is made once, when it's sent, and kept for any retry, so a
// retry can never store it twice. The server's list (re-read every 30 seconds) takes over a sent
// message once it has it.

export interface PendingMessage {
  id: string;
  body: string;
  key: string;
  state: "sending" | "failed" | "limited";
}

export type ThreadItem =
  | { kind: "message"; message: MessageView }
  | { kind: "pending"; pending: PendingMessage };

export type SendFn = (body: string, key: string) => Promise<SendMessageResult>;

export function useClaimMessages(server: MessageView[], send: SendFn) {
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [sent, setSent] = useState<MessageView[]>([]);
  const counter = useRef(0);

  const setState = (id: string, state: PendingMessage["state"]) =>
    setPending((list) => list.map((p) => (p.id === id ? { ...p, state } : p)));

  async function deliver(item: PendingMessage) {
    setState(item.id, "sending");
    let result: SendMessageResult | null;
    try {
      result = await send(item.body, item.key);
    } catch {
      result = null;
    }
    if (result?.ok) {
      const data = result.data;
      setSent((list) => [...list, { ...data, createdAt: new Date(data.createdAt) }]);
      setPending((list) => list.filter((p) => p.id !== item.id));
      return;
    }
    setState(item.id, result && "limited" in result ? "limited" : "failed");
  }

  // The server's copy wins; this page's own sends fill the gap until it has them
  const known = new Set(server.map((m) => m.id));
  const items: ThreadItem[] = [
    ...[...server, ...sent.filter((m) => !known.has(m.id))].map((message) => ({
      kind: "message" as const,
      message,
    })),
    ...pending.map((p) => ({ kind: "pending" as const, pending: p })),
  ];

  return {
    items,
    send: (body: string) => {
      const item: PendingMessage = {
        id: `pending-${++counter.current}`,
        body,
        key: crypto.randomUUID(),
        state: "sending",
      };
      setPending((list) => [...list, item]);
      void deliver(item);
    },
    retry: (id: string) => {
      const item = pending.find((p) => p.id === id);
      if (item) void deliver(item);
    },
  };
}
