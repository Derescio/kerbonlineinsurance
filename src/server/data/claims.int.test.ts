import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveActor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { claimEvents, claimMessages, claimSettlements, claims, users } from "#/server/db/schema";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeClaim, makeCustomer, makeFile, makePolicy, makeStaff } from "#/test/factories";

import { getMyClaimPage, getMyClaimsCentre, getMyOpenClaimsSummary } from "./claims";

// The claim page's reads (6.6, decisions 2, 17 and 18): the customer's own sent claim with what
// they may see, the Claims centre's rows and the Overview's Open claims card.

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await truncateAll();
  setObjectStore(new MemoryObjectStore());
});
afterEach(() => {
  setObjectStore(null);
  vi.unstubAllEnvs();
});

async function customer() {
  const row = await makeCustomer();
  const actor = (await resolveActor(getDb(), row.userId))!;
  return { actor, customerId: row.id, userId: row.userId };
}

const at = (iso: string) => new Date(iso);

/** A sent claim with a handler, a timeline, a settlement, messages and files */
async function fullClaim(status = "approved") {
  const me = await customer();
  const handler = await makeStaff({ displayName: "Priya Shah" });
  const policy = await makePolicy({ customerId: me.customerId });
  const claim = await makeClaim({
    customerId: me.customerId,
    policyId: policy.id,
    status,
    assignedHandlerId: handler.userId,
    submittedAt: at("2026-09-24T16:58:00Z"),
    updatedAt: at("2026-09-25T08:12:00Z"),
  });
  await getDb()
    .insert(claimEvents)
    .values([
      {
        claimId: claim.id,
        type: "submitted",
        visibility: "customer",
        toStatus: "received",
        actorUserId: me.userId,
        createdAt: at("2026-09-24T16:58:00Z"),
      },
      {
        claimId: claim.id,
        type: "status_changed",
        visibility: "customer",
        fromStatus: "received",
        toStatus: "assessing",
        actorUserId: handler.userId,
        createdAt: at("2026-09-25T08:12:00Z"),
      },
      {
        claimId: claim.id,
        type: "details_checked",
        visibility: "internal",
        note: "Policy and cover checked.",
        actorUserId: handler.userId,
        createdAt: at("2026-10-05T08:42:00Z"),
      },
    ]);
  await getDb().insert(claimSettlements).values({
    claimId: claim.id,
    approvedAmountPence: 184_000,
    excessPence: 35_000,
    payoutPence: 149_000,
    payeeName: "J Carter",
    accountLast4: "4821",
    expectedOn: "2026-10-10",
    approvedBy: handler.userId,
  });
  await getDb()
    .insert(claimMessages)
    .values([
      {
        claimId: claim.id,
        senderUserId: handler.userId,
        senderKind: "staff",
        body: "Thanks for your claim.",
        readAt: at("2026-09-26T11:31:00Z"),
        createdAt: at("2026-09-26T09:05:00Z"),
      },
      {
        claimId: claim.id,
        senderUserId: me.userId,
        senderKind: "customer",
        body: "Do you need any photos?",
        createdAt: at("2026-09-26T11:31:00Z"),
      },
      {
        claimId: claim.id,
        senderUserId: handler.userId,
        senderKind: "staff",
        body: "Yes please.",
        createdAt: at("2026-09-26T13:10:00Z"),
      },
    ]);
  const ready = await makeFile({ claimId: claim.id, status: "ready" });
  await makeFile({ claimId: claim.id, status: "pending" });
  return { ...me, handler, policy, claim, ready };
}

const read = (actor: Awaited<ReturnType<typeof customer>>["actor"], reference: string) =>
  getMyClaimPage(actor, { reference });

describe("getMyClaimPage", () => {
  it("returns the customer's own claim with customer events only, the settlement, messages with names and isNew, and files without pending rows", async () => {
    const { actor, claim, ready } = await fullClaim();
    const page = await read(actor, claim.reference);
    if (page.status !== "submitted") throw new Error("expected a sent claim");
    const view = page.claim;
    expect(view).toMatchObject({
      reference: claim.reference,
      status: "approved",
      handlerName: "Priya Shah",
    });
    expect(view.events.map((e) => e.type)).toEqual(["submitted", "status_changed"]);
    expect(view.settlement).toMatchObject({
      approvedPence: 184_000,
      payoutPence: 149_000,
      payeeName: "J Carter",
      accountLast4: "4821",
      status: "scheduled",
      expectedOn: "2026-10-10",
      paidAt: null,
    });
    expect(view.messages.map((m) => [m.from, m.senderName, m.isNew])).toEqual([
      ["staff", "Priya Shah", false],
      ["customer", null, false],
      ["staff", "Priya Shah", true],
    ]);
    expect(view.files.map((f) => f.id)).toEqual([ready.id]);
    expect(view.policyLine).not.toBe("");
  });

  it("says when it read, by the server's clock, from before its reads", async () => {
    const { actor, claim } = await fullClaim();
    const before = new Date();
    const page = await read(actor, claim.reference);
    if (page.status !== "submitted") throw new Error("expected a sent claim");
    expect(page.claim.readAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(page.claim.readAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("never holds a staff user id", async () => {
    const { actor, claim, handler } = await fullClaim();
    const page = await read(actor, claim.reference);
    expect(JSON.stringify(page)).not.toContain(handler.userId);
  });

  it("another customer's reference is NOT_FOUND", async () => {
    const { claim } = await fullClaim();
    const other = await customer();
    await expect(read(other.actor, claim.reference)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a draft returns { status: 'draft' }", async () => {
    const me = await customer();
    const claim = await makeClaim({ customerId: me.customerId, status: "draft" });
    expect(await read(me.actor, claim.reference)).toEqual({ status: "draft" });
  });

  it("lastUpdatedAt is the newest of claim, visible event, message and ready file, and ignores an internal event", async () => {
    const { actor, claim } = await fullClaim();
    const page = await read(actor, claim.reference);
    if (page.status !== "submitted") throw new Error("expected a sent claim");
    // The ready file is made now, after every dated row; the internal note (5 Oct) is ignored
    expect(page.claim.lastUpdatedAt.getTime()).toBeGreaterThan(
      at("2026-10-05T08:42:00Z").getTime(),
    );

    await getDb()
      .update(claims)
      .set({ updatedAt: at("2026-09-20T00:00:00Z") })
      .where(eq(claims.id, claim.id));
    const files = await import("#/server/db/schema").then((s) => s.files);
    await getDb().delete(files).where(eq(files.claimId, claim.id));
    const again = await read(actor, claim.reference);
    if (again.status !== "submitted") throw new Error("expected a sent claim");
    expect(again.claim.lastUpdatedAt).toEqual(at("2026-09-26T13:10:00Z"));
  });

  it("a deleted staff sender gives senderName null", async () => {
    const { actor, claim, handler } = await fullClaim();
    await getDb().update(claims).set({ assignedHandlerId: null }).where(eq(claims.id, claim.id));
    await getDb().delete(claimSettlements).where(eq(claimSettlements.claimId, claim.id));
    const { staffMembers } = await import("#/server/db/schema");
    await getDb().delete(staffMembers).where(eq(staffMembers.userId, handler.userId));
    await getDb().delete(users).where(eq(users.id, handler.userId));
    const page = await read(actor, claim.reference);
    if (page.status !== "submitted") throw new Error("expected a sent claim");
    expect(page.claim.handlerName).toBeNull();
    expect(page.claim.messages.filter((m) => m.from === "staff").map((m) => m.senderName)).toEqual([
      null,
      null,
    ]);
  });
});

describe("the Claims centre and the Overview", () => {
  it("Claims centre rows carry policyLine, updatedAt and hasNewMessage", async () => {
    const { actor, claim } = await fullClaim();
    const centre = await getMyClaimsCentre(actor, {});
    expect(centre.open).toEqual([
      expect.objectContaining({
        reference: claim.reference,
        hasNewMessage: true,
        policyLine: expect.any(String),
        updatedAt: expect.any(Date),
      }),
    ]);
  });

  it("getMyOpenClaimsSummary counts received/assessing/approved, names the newest, counts unread staff messages on open claims only", async () => {
    const { actor, customerId, policy } = await fullClaim("assessing");
    const newest = await makeClaim({ customerId, policyId: policy.id, status: "received" });
    const settled = await makeClaim({ customerId, policyId: policy.id, status: "settled" });
    await getDb().insert(claimMessages).values({
      claimId: settled.id,
      senderKind: "staff",
      body: "All done.",
    });
    expect(await getMyOpenClaimsSummary(actor, {})).toEqual({
      count: 2,
      newest: { reference: newest.reference, status: "received" },
      newMessages: 1,
    });
  });

  it("with nothing open: count 0 and no newest", async () => {
    const me = await customer();
    expect(await getMyOpenClaimsSummary(me.actor, {})).toEqual({
      count: 0,
      newest: null,
      newMessages: 0,
    });
  });
});
