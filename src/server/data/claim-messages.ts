import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { rejected } from "#/lib/validation";
import { OPEN_CLAIM_STATUSES } from "#/server/account/constants";
import type { Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { claimMessages, claims, notifications } from "#/server/db/schema";
import type { Tx } from "#/server/db/tx";

import type { MessageView } from "./claims";
import { defineWrite } from "./define";
import { claimPagePath } from "./notification-rows";

// The customer's side of a claim's thread (6.6, decisions 8–10). Bodies are stored as typed and
// always shown as plain text. No audit row (the message is its own record) and no notification
// (the customer sent it); 6.10 notifies the customer when a handler replies.

export const MESSAGE_RULE = { max: 30, windowSeconds: 60 * 60 };
export const MESSAGE_MAX = 2000;
export const MESSAGE_CLOSED = "This claim is closed to new messages.";
export const MESSAGE_EMPTY = "Write a message first.";
export const MESSAGE_TOO_LONG = "Keep your message to 2,000 characters.";

/** A write's result is JSON (a replay returns the stored copy), so the time travels as ISO */
export type SentMessage = Omit<MessageView, "createdAt"> & { createdAt: string };

/** A sent claim the customer can still write on: open, or declined so they can disagree */
const MESSAGE_STATUSES: readonly string[] = [...OPEN_CLAIM_STATUSES, "declined"];

const reference = z.string().regex(/^KRB-C-[0-9]{5}$/);

async function myClaim(tx: Tx, actor: Actor, ref: string) {
  if (!actor.customerId) throw new AuthzError("NOT_FOUND");
  const [claim] = await tx
    .select({ id: claims.id, status: claims.status })
    .from(claims)
    .where(and(eq(claims.reference, ref), eq(claims.customerId, actor.customerId)));
  if (!claim) throw new AuthzError("NOT_FOUND");
  return claim;
}

export const sendMyClaimMessage = defineWrite(
  // The length is checked on the trimmed text below, with its own sentence
  z.object({ reference, body: z.string().max(MESSAGE_MAX * 4) }),
  {
    idempotent: { action: "claim.message" },
    limit: { action: "claim.message", rule: MESSAGE_RULE },
  },
  async (actor, input, tx) => {
    const claim = await myClaim(tx, actor, input.reference);
    if (!MESSAGE_STATUSES.includes(claim.status)) return rejected(MESSAGE_CLOSED);
    const body = input.body.trim();
    if (!body) return rejected(MESSAGE_EMPTY);
    if (body.length > MESSAGE_MAX) return rejected(MESSAGE_TOO_LONG);

    const [row] = await tx
      .insert(claimMessages)
      .values({ claimId: claim.id, senderUserId: actor.userId, senderKind: "customer", body })
      .returning({ id: claimMessages.id, createdAt: claimMessages.createdAt });
    return {
      id: row!.id,
      from: "customer",
      senderName: null,
      body,
      createdAt: row!.createdAt.toISOString(),
      isNew: false,
    } satisfies SentMessage;
  },
);

/**
 * The claim page has shown the thread (decision 10): its staff messages up to `upTo` (the newest
 * one the page rendered) and the customer's notifications for this claim are read. A message that
 * lands after `upTo` stays unread. The page's Date has milliseconds and the column microseconds,
 * so the column is truncated before comparing.
 */
export const markMyClaimSeen = defineWrite(
  z.object({ reference, upTo: z.coerce.date() }),
  {},
  async (actor, input, tx) => {
    const claim = await myClaim(tx, actor, input.reference);
    // Never later than now: a page can't have shown what hasn't arrived
    const upTo = sql`least(${input.upTo.toISOString()}::timestamptz, now())`;
    const messages = await tx
      .update(claimMessages)
      .set({ readAt: sql`now()` })
      .where(
        and(
          eq(claimMessages.claimId, claim.id),
          eq(claimMessages.senderKind, "staff"),
          isNull(claimMessages.readAt),
          sql`date_trunc('milliseconds', ${claimMessages.createdAt}) <= ${upTo}`,
        ),
      )
      .returning({ id: claimMessages.id });
    const read = await tx
      .update(notifications)
      .set({ readAt: sql`now()` })
      .where(
        and(
          eq(notifications.userId, actor.userId),
          isNull(notifications.readAt),
          eq(notifications.linkPath, claimPagePath(input.reference)),
          // A notification that arrived after the page's read stays for the bell
          sql`date_trunc('milliseconds', ${notifications.createdAt}) <= ${upTo}`,
        ),
      )
      .returning({ id: notifications.id });
    return { messages: messages.length, notifications: read.length };
  },
);
