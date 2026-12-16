import type { UIMessage } from "ai";
import { z } from "zod";

import { MAX_ASSISTANT_CHARS, MAX_MESSAGES, MAX_USER_CHARS } from "#/features/kerbie/limits";

import { pageIdOf } from "./page-ids";
import { verifyReply } from "./signing";

// Checking a chat request (7.2, decision 6.1), before the kill switch, the rate limit or the model.
// The panel sends exactly { messages, turnstileToken? }: anything else is refused. Only the user's
// and Kerbie's own (signed) messages are accepted, so a client can't add instructions.

export const MAX_BODY_BYTES = 32_768;
export { MAX_ASSISTANT_CHARS, MAX_MESSAGES, MAX_USER_CHARS };

const id = z.string().min(1).max(100);
const textPart = (max: number) =>
  z.tuple([z.strictObject({ type: z.literal("text"), text: z.string().max(max) })]);

const userMessage = z.strictObject({
  id,
  role: z.literal("user"),
  parts: z.tuple([
    z.strictObject({
      type: z.literal("text"),
      text: z.string().trim().min(1).max(MAX_USER_CHARS),
    }),
  ]),
});

const assistantMessage = z.strictObject({
  id,
  role: z.literal("assistant"),
  parts: textPart(MAX_ASSISTANT_CHARS),
  metadata: z.strictObject({ sig: z.string().max(100), at: z.number() }),
});

const chatRequest = z.strictObject({
  messages: z
    .array(z.discriminatedUnion("role", [userMessage, assistantMessage]))
    .min(1)
    .max(MAX_MESSAGES)
    .refine((messages) => messages.at(-1)?.role === "user", "the last message must be the user's"),
  turnstileToken: z.string().min(1).max(4096).optional(),
  // The panel's route id (7.3, decision 3): optional, and anything unknown is kept as null
  page: z.unknown().optional(),
});

export type ChatRequest =
  | { ok: true; messages: UIMessage[]; turnstileToken: string | null; page: string | null }
  | { ok: false; field: string };

export async function parseChatRequest(raw: unknown, now: number): Promise<ChatRequest> {
  const parsed = chatRequest.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, field: String(parsed.error.issues[0]?.path[0] ?? "body") };
  }
  for (const message of parsed.data.messages) {
    if (message.role !== "assistant") continue;
    if (!(await verifyReply(message.parts[0].text, message.metadata, now))) {
      return { ok: false, field: "messages" };
    }
  }
  return {
    ok: true,
    messages: parsed.data.messages as UIMessage[],
    turnstileToken: parsed.data.turnstileToken ?? null,
    page: pageIdOf(parsed.data.page),
  };
}
