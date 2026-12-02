import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveActor, type Actor } from "#/server/auth/actor";
import { RateLimitError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { claimMessages, notifications } from "#/server/db/schema";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeClaim, makeCustomer, makeStaff } from "#/test/factories";

import {
  MESSAGE_CLOSED,
  MESSAGE_EMPTY,
  MESSAGE_TOO_LONG,
  markMyClaimSeen,
  sendMyClaimMessage,
} from "./claim-messages";

// The customer's side of a claim's messages (6.6, decisions 9 and 10)

afterAll(closeDb);
beforeEach(async () => {
  // rateLimitSubject reads its secret from the whole auth env
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
});
afterEach(() => vi.unstubAllEnvs());

const ctx = { headers: new Headers() };

async function customerWithClaim(status = "assessing") {
  const row = await makeCustomer();
  const actor = (await resolveActor(getDb(), row.userId))!;
  const claim = await makeClaim({ customerId: row.id, status });
  return { actor, claim, userId: row.userId };
}

const send = (actor: Actor, reference: string, body: string, key = randomUUID()) =>
  sendMyClaimMessage(actor, { input: { reference, body }, idempotencyKey: key }, ctx);

const seen = (actor: Actor, reference: string, upTo: Date) =>
  markMyClaimSeen(actor, { input: { reference, upTo } }, ctx);

const messagesOf = (claimId: string) =>
  getDb().select().from(claimMessages).where(eq(claimMessages.claimId, claimId));

describe("sendMyClaimMessage", () => {
  it("stores a trimmed customer message", async () => {
    const { actor, claim, userId } = await customerWithClaim();
    const result = await send(actor, claim.reference, "  Do you need any photos?\n ");
    expect(result).toMatchObject({
      ok: true,
      data: { from: "customer", senderName: null, body: "Do you need any photos?", isNew: false },
    });
    expect(await messagesOf(claim.id)).toMatchObject([
      { senderKind: "customer", senderUserId: userId, body: "Do you need any photos?" },
    ]);
  });

  it("same key twice → one row", async () => {
    const { actor, claim } = await customerWithClaim();
    const key = randomUUID();
    const first = await send(actor, claim.reference, "Hello", key);
    const second = await send(actor, claim.reference, "Hello", key);
    expect(second).toEqual(first);
    expect(await messagesOf(claim.id)).toHaveLength(1);
  });

  it("refuses draft and settled with MESSAGE_CLOSED; allows declined", async () => {
    for (const status of ["draft", "settled"]) {
      const { actor, claim } = await customerWithClaim(status);
      expect(await send(actor, claim.reference, "Hello")).toMatchObject({
        ok: false,
        error: { message: MESSAGE_CLOSED },
      });
    }
    const { actor, claim } = await customerWithClaim("declined");
    expect((await send(actor, claim.reference, "I disagree.")).ok).toBe(true);
  });

  it("refuses blank and 2,001 characters", async () => {
    const { actor, claim } = await customerWithClaim();
    expect(await send(actor, claim.reference, "   \n ")).toMatchObject({
      ok: false,
      error: { message: MESSAGE_EMPTY },
    });
    expect(await send(actor, claim.reference, "x".repeat(2001))).toMatchObject({
      ok: false,
      error: { message: MESSAGE_TOO_LONG },
    });
    expect((await send(actor, claim.reference, "x".repeat(2000))).ok).toBe(true);
  });

  it("another customer's reference is NOT_FOUND", async () => {
    const { claim } = await customerWithClaim();
    const other = await customerWithClaim();
    await expect(send(other.actor, claim.reference, "Hello")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("the 31st message in an hour is refused by the limit", async () => {
    const { actor, claim } = await customerWithClaim();
    for (let i = 0; i < 30; i++) {
      expect((await send(actor, claim.reference, `Message ${i}`)).ok).toBe(true);
    }
    await expect(send(actor, claim.reference, "One more")).rejects.toBeInstanceOf(RateLimitError);
  }, 30_000);
});

describe("markMyClaimSeen", () => {
  it("marks this claim's staff messages up to upTo, leaves a later one and the customer's own, marks only this user's notifications for the claim's page", async () => {
    const { actor, claim, userId } = await customerWithClaim();
    const handler = await makeStaff();
    const t = (m: number) => new Date(Date.UTC(2026, 8, 26, 10, m));
    await getDb()
      .insert(claimMessages)
      .values([
        {
          claimId: claim.id,
          senderUserId: handler.userId,
          senderKind: "staff",
          body: "One",
          createdAt: t(0),
        },
        {
          claimId: claim.id,
          senderUserId: userId,
          senderKind: "customer",
          body: "Mine",
          createdAt: t(1),
        },
        {
          claimId: claim.id,
          senderUserId: handler.userId,
          senderKind: "staff",
          body: "Two",
          createdAt: t(2),
        },
        {
          claimId: claim.id,
          senderUserId: handler.userId,
          senderKind: "staff",
          body: "Late",
          createdAt: t(5),
        },
      ]);
    const other = await customerWithClaim();
    const page = `/account/claims/${claim.reference}`;
    await getDb()
      .insert(notifications)
      .values(
        [
          { userId, type: "claim.message", title: "New", body: "x", linkPath: page },
          {
            userId,
            type: "claim.updated",
            title: "Other",
            body: "x",
            linkPath: "/account/claims/KRB-C-99999",
          },
          {
            userId: other.userId,
            type: "claim.message",
            title: "Theirs",
            body: "x",
            linkPath: page,
          },
          // All before the page's read at t(2)
        ].map((n) => ({ ...n, createdAt: t(0) })),
      );

    const result = await seen(actor, claim.reference, t(2));
    expect(result).toMatchObject({ ok: true, data: { messages: 2, notifications: 1 } });

    const rows = await messagesOf(claim.id);
    const readOf = (body: string) => rows.find((r) => r.body === body)!.readAt;
    expect(readOf("One")).not.toBeNull();
    expect(readOf("Two")).not.toBeNull();
    expect(readOf("Late")).toBeNull();
    expect(readOf("Mine")).toBeNull();
    const notes = await getDb().select().from(notifications);
    expect(notes.find((n) => n.title === "New")!.readAt).not.toBeNull();
    expect(notes.find((n) => n.title === "Other")!.readAt).toBeNull();
    expect(notes.find((n) => n.title === "Theirs")!.readAt).toBeNull();
  });

  it("leaves a notification that arrived after upTo, and treats a future upTo as now", async () => {
    const { actor, claim, userId } = await customerWithClaim();
    const handler = await makeStaff();
    const page = `/account/claims/${claim.reference}`;
    const shown = new Date(Date.now() - 60_000);
    await getDb()
      .insert(notifications)
      .values({ userId, type: "claim.message", title: "Later", body: "x", linkPath: page });
    await getDb()
      .insert(claimMessages)
      .values({
        claimId: claim.id,
        senderUserId: handler.userId,
        senderKind: "staff",
        body: "Not sent yet",
        createdAt: new Date(Date.now() + 3_600_000),
      });
    expect(await seen(actor, claim.reference, shown)).toMatchObject({
      data: { messages: 0, notifications: 0 },
    });
    expect(await seen(actor, claim.reference, new Date(Date.now() + 86_400_000))).toMatchObject({
      data: { messages: 0, notifications: 1 },
    });
  });

  it("marks a message whose stored time has microseconds, given the millisecond time the page read", async () => {
    const { actor, claim } = await customerWithClaim();
    const handler = await makeStaff();
    // now() keeps microseconds; the page only ever sees the Date it was sent
    const [row] = await getDb()
      .insert(claimMessages)
      .values({ claimId: claim.id, senderUserId: handler.userId, senderKind: "staff", body: "Now" })
      .returning();
    expect(await seen(actor, claim.reference, row!.createdAt)).toMatchObject({
      data: { messages: 1 },
    });
  });

  it("another customer's reference is NOT_FOUND", async () => {
    const { claim } = await customerWithClaim();
    const other = await customerWithClaim();
    await expect(seen(other.actor, claim.reference, new Date())).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
