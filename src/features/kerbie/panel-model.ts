import type { UIMessage } from "ai";

import { MAX_MESSAGES, PANEL_REPLY_CUTOFF_MS } from "./limits";

// What the panel sends and how it reads errors (7.2, decisions 8, 10 and 20). Pure, so it's tested
// without a browser.

export type PanelError =
  | "bot_check"
  | "slow_down"
  | "daily_limit"
  | "unavailable"
  | "bad_request"
  | "failed";

const CODES: readonly PanelError[] = [
  "bot_check",
  "slow_down",
  "daily_limit",
  "unavailable",
  "bad_request",
  "failed",
];

interface ReplySignature {
  sig: string;
  at: number;
}

export function textOf(message: UIMessage): string {
  return message.parts
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("");
}

function signatureOf(message: UIMessage): ReplySignature | null {
  const meta = message.metadata as Partial<ReplySignature> | undefined;
  return meta && typeof meta.sig === "string" && typeof meta.at === "number"
    ? { sig: meta.sig, at: meta.at }
    : null;
}

/**
 * The history to send: Kerbie's replies only when signed and under the cutoff (a stopped, failed
 * or old reply stays on screen but is left out, with the question it answered), each message as one
 * text part, at most the last 10, starting with the user's and ending with the user's.
 */
export function messagesToSend(messages: UIMessage[], now: number): UIMessage[] {
  const kept: UIMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      kept.push({ id: message.id, role: "user", parts: [{ type: "text", text: textOf(message) }] });
      continue;
    }
    if (message.role !== "assistant") continue;
    const signature = signatureOf(message);
    if (!signature || now - signature.at >= PANEL_REPLY_CUTOFF_MS) {
      if (kept.at(-1)?.role === "user") kept.pop();
      continue;
    }
    kept.push({
      id: message.id,
      role: "assistant",
      parts: [{ type: "text", text: textOf(message) }],
      metadata: signature,
    });
  }
  while (kept.at(-1)?.role === "assistant") kept.pop();
  const recent = kept.slice(-MAX_MESSAGES);
  while (recent[0]?.role === "assistant") recent.shift();
  return recent;
}

/** The route's `{ error }` code from a failed request (the transport puts the body in the message) */
export function errorCode(error: unknown): PanelError {
  if (!(error instanceof Error)) return "failed";
  try {
    const code = (JSON.parse(error.message) as { error?: unknown }).error;
    return CODES.includes(code as PanelError) ? (code as PanelError) : "failed";
  } catch {
    return "failed";
  }
}
