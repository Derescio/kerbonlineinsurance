import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { notifications } from "#/server/db/schema";

import { defineRead, defineWrite } from "./define";

// The bell (6.6, decision 14): a user's own notifications, newest first. Any signed-in user has
// some (staff included), so nothing here needs a customer row.

export const BELL_LIMIT = 10;

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  linkPath: string | null;
  createdAt: Date;
  unread: boolean;
}

export const listMyNotifications = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<NotificationView[]> => {
    const rows = await db
      .select({
        id: notifications.id,
        type: notifications.type,
        title: notifications.title,
        body: notifications.body,
        linkPath: notifications.linkPath,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .where(eq(notifications.userId, actor.userId))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(BELL_LIMIT);
    return rows.map(({ readAt, ...row }) => ({ ...row, unread: readAt === null }));
  },
);

export const countMyUnread = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<number> => {
    const [row] = await db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, actor.userId), isNull(notifications.readAt)));
    return row?.n ?? 0;
  },
);

/** The given ids, or with none every unread one; only ever the user's own */
export const markMyNotificationsRead = defineWrite(
  z.object({ ids: z.array(z.uuid()).max(50).optional() }),
  {},
  async (actor, { ids }, tx) => {
    if (ids && ids.length === 0) return { marked: 0 };
    const marked = await tx
      .update(notifications)
      .set({ readAt: sql`now()` })
      .where(
        and(
          eq(notifications.userId, actor.userId),
          isNull(notifications.readAt),
          ids ? inArray(notifications.id, ids) : undefined,
        ),
      )
      .returning({ id: notifications.id });
    return { marked: marked.length };
  },
);
