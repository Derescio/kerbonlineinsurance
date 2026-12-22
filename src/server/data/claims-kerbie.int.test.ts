import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { resolveActor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { claimMessages, claimSettlements } from "#/server/db/schema";
import { truncateAll } from "#/test/db";
import { makeClaim, makeCustomer, makePolicy, makeStaff } from "#/test/factories";

import { listMyClaimsForKerbie } from "./claims";

// Kerbie's claims read (7.4, decisions 4, 25 and 26): the customer's own sent claims, an unread
// count and the settlement's state, never a message body or an amount, and nothing marked read.

afterAll(closeDb);
beforeEach(truncateAll);

async function customer() {
  const row = await makeCustomer();
  const actor = (await resolveActor(getDb(), row.userId))!;
  return { actor, customerId: row.id, userId: row.userId };
}

/** Every key at any depth, for "no amount anywhere" */
function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.entries(value).flatMap(([k, v]) => [k, ...keysDeep(v)]);
  }
  return [];
}

describe("listMyClaimsForKerbie", () => {
  it("only my claims", async () => {
    const me = await customer();
    const other = await customer();
    const mine = await makeClaim({ customerId: me.customerId });
    await makeClaim({ customerId: other.customerId });
    const rows = await listMyClaimsForKerbie(me.actor, {});
    expect(rows.map((r) => r.reference)).toEqual([mine.reference]);
  });

  it("gives the policy's reference", async () => {
    const me = await customer();
    const policy = await makePolicy({ customerId: me.customerId });
    await makeClaim({ customerId: me.customerId, policyId: policy.id });
    const [row] = await listMyClaimsForKerbie(me.actor, {});
    expect(row!.policyReference).toBe(policy.reference);
  });

  it("unread counts staff messages only, and reading marks nothing read", async () => {
    const me = await customer();
    const handler = await makeStaff({ displayName: "Priya Shah" });
    const claim = await makeClaim({ customerId: me.customerId });
    await getDb()
      .insert(claimMessages)
      .values([
        { claimId: claim.id, senderKind: "staff", senderUserId: handler.userId, body: "One" },
        { claimId: claim.id, senderKind: "staff", senderUserId: handler.userId, body: "Two" },
        { claimId: claim.id, senderKind: "customer", senderUserId: me.userId, body: "Mine" },
      ]);
    const [row] = await listMyClaimsForKerbie(me.actor, {});
    expect(row!.unread).toBe(2);
    const messages = await getDb()
      .select({ readAt: claimMessages.readAt })
      .from(claimMessages)
      .where(eq(claimMessages.claimId, claim.id));
    expect(messages.every((m) => m.readAt === null)).toBe(true);
  });

  it("settlement state without amounts, and no message body", async () => {
    const me = await customer();
    const handler = await makeStaff({ displayName: "Priya Shah" });
    const claim = await makeClaim({ customerId: me.customerId, status: "approved" });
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
    await getDb().insert(claimMessages).values({
      claimId: claim.id,
      senderKind: "staff",
      senderUserId: handler.userId,
      body: "Paid soon",
    });
    const rows = await listMyClaimsForKerbie(me.actor, {});
    expect(rows[0]!.settlement).toEqual({
      status: "scheduled",
      expectedOn: "2026-10-10",
      paidAt: null,
    });
    expect(keysDeep(rows).filter((k) => /pence|body|payee|account/i.test(k))).toEqual([]);
    expect(JSON.stringify(rows)).not.toContain("Paid soon");
    expect(JSON.stringify(rows)).not.toContain("4821");
  });

  it("drafts left out", async () => {
    const me = await customer();
    await makeClaim({ customerId: me.customerId, status: "draft" });
    expect(await listMyClaimsForKerbie(me.actor, {})).toEqual([]);
  });

  it("at most 5, newest first", async () => {
    const me = await customer();
    const made = [];
    for (let i = 0; i < 6; i++) {
      made.push(
        await makeClaim({
          customerId: me.customerId,
          createdAt: new Date(Date.parse("2026-11-01T09:00:00Z") + i * 60_000),
        }),
      );
    }
    const rows = await listMyClaimsForKerbie(me.actor, {});
    expect(rows.map((r) => r.reference)).toEqual(
      made
        .slice(1)
        .reverse()
        .map((c) => c.reference),
    );
  });

  it("a signed-in user with no customer record gets none", async () => {
    const me = await customer();
    expect(await listMyClaimsForKerbie({ ...me.actor, customerId: null }, {})).toEqual([]);
  });
});
