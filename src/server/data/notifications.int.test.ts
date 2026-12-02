import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { resolveActor, type Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { notifications } from "#/server/db/schema";
import { truncateAll } from "#/test/db";
import { makeUser } from "#/test/factories";

import { countMyUnread, listMyNotifications, markMyNotificationsRead } from "./notifications";

// The bell (6.6, decision 14): each user's own notifications, newest first, and marking them read

afterAll(closeDb);
beforeEach(truncateAll);

const ctx = { headers: new Headers() };

async function user() {
  const row = await makeUser();
  return { actor: (await resolveActor(getDb(), row.id))!, userId: row.id };
}

async function notes(userId: string, n: number, read = false) {
  const rows = await getDb()
    .insert(notifications)
    .values(
      Array.from({ length: n }, (_, i) => ({
        userId,
        type: "claim.updated",
        title: `Update ${i}`,
        body: "x",
        linkPath: "/account/claims",
        createdAt: new Date(Date.UTC(2026, 8, 1 + i)),
        readAt: read ? new Date() : null,
      })),
    )
    .returning();
  return rows;
}

const mark = (actor: Actor, ids?: string[]) =>
  markMyNotificationsRead(actor, { input: ids ? { ids } : {} }, ctx);

describe("the bell's reads", () => {
  it("lists only the user's own, newest first, at most 10", async () => {
    const me = await user();
    const other = await user();
    await notes(me.userId, 12);
    await notes(other.userId, 2);
    const list = await listMyNotifications(me.actor, {});
    expect(list).toHaveLength(10);
    expect(list[0]).toMatchObject({
      title: "Update 11",
      unread: true,
      linkPath: "/account/claims",
    });
    expect(list.at(-1)!.title).toBe("Update 2");
  });

  it("counts unread", async () => {
    const me = await user();
    await notes(me.userId, 3);
    await notes(me.userId, 2, true);
    expect(await countMyUnread(me.actor, {})).toBe(3);
  });
});

describe("markMyNotificationsRead", () => {
  it("marks the given ids, ignoring another user's id", async () => {
    const me = await user();
    const other = await user();
    const [mine] = await notes(me.userId, 2);
    const [theirs] = await notes(other.userId, 1);
    expect(await mark(me.actor, [mine!.id, theirs!.id])).toEqual({ ok: true, data: { marked: 1 } });
    expect(await countMyUnread(me.actor, {})).toBe(1);
    expect(await countMyUnread(other.actor, {})).toBe(1);
  });

  it("marks all", async () => {
    const me = await user();
    await notes(me.userId, 4);
    expect(await mark(me.actor)).toEqual({ ok: true, data: { marked: 4 } });
    expect(await countMyUnread(me.actor, {})).toBe(0);
  });
});
