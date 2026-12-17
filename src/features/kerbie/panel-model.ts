import type { ActionDecided, KerbieDataPart, SourceChip } from "./display";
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

/**
 * The thread with a confirm card's result written onto its part (7.5, decision 9), so the thread
 * the tab keeps shows the outcome after a reload instead of a live Confirm button
 */
export function withDecided(
  messages: UIMessage[],
  messageId: string,
  actionId: string,
  decided: ActionDecided,
): UIMessage[] {
  return messages.map((message) =>
    message.id !== messageId
      ? message
      : {
          ...message,
          parts: message.parts.map((part) => {
            if (part.type !== "data-kerbie" || !("data" in part)) return part;
            const data = part.data as KerbieDataPart;
            if (data.display?.kind !== "action" || data.display.actionId !== actionId) return part;
            return { ...part, data: { ...data, decided } };
          }),
        },
  );
}

/** The tools' display parts on one of Kerbie's replies, in the order they ran (7.4, decision 13) */
export function displayOf(message: UIMessage): KerbieDataPart[] {
  return message.parts
    .filter(
      (part): part is { type: "data-kerbie"; data: KerbieDataPart } =>
        part.type === "data-kerbie" && typeof part === "object" && "data" in part,
    )
    .map((part) => part.data);
}

/**
 * The source chips to show under a reply. A part's chips that name a record (a policy or claim
 * reference) show only when the reply mentions it, so asking about the car doesn't also show the
 * home policy; if the reply names none of them, they all show. Chips with no reference always show.
 */
export function chipsFor(parts: KerbieDataPart[], replyText: string): SourceChip[] {
  const shown: SourceChip[] = [];
  const add = (chip: SourceChip) => {
    if (!shown.some((c) => c.href === chip.href)) shown.push(chip);
  };
  for (const { display } of parts) {
    if (!display) continue;
    if (display.kind === "documents") add(display.chip);
    if (display.kind !== "policies" && display.kind !== "claims") continue;
    const named = display.chips.filter((chip) => chip.ref !== null && replyText.includes(chip.ref));
    for (const chip of named.length > 0 ? named : display.chips) add(chip);
  }
  return shown;
}
