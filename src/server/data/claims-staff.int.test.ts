import { randomUUID } from "node:crypto";

import { and, eq, isNull } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveActor, type Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import { closeDb, getDb } from "#/server/db/client";
import { workingDaysFrom } from "#/features/claims/money";
import { todayIso } from "#/features/quote/schemas/dates";
import { ASSIGN_FIRST, CLAIM_CHANGED } from "#/features/staff/claims/types";
import { NOT_FRESH } from "#/features/staff/types";
import {
  auditLog,
  claimEvents,
  claimMessages,
  claims,
  claimSettlements,
  jobs,
  notifications,
  staffMembers,
} from "#/server/db/schema";
import { setObjectStore } from "#/server/uploads/store";
import { MemoryObjectStore } from "#/server/uploads/store-memory";
import { env } from "#/test/auth";
import { truncateAll } from "#/test/db";
import { makeClaim, makeCustomer, makeFile, makePolicy, makeStaff } from "#/test/factories";

import { getMyClaimPage } from "./claims";
import {
  staffAddClaimNote,
  staffAssignableHandlers,
  staffAssignClaim,
  staffClaimCounts,
  staffGetClaim,
  staffListClaims,
  staffMarkPaid,
  staffMoveClaim,
  staffReassignClaim,
  staffReplyToClaim,
  staffSaveSettlement,
} from "./claims-staff";
import { staffGetFileUrl, staffListClaimFiles } from "./files";

// The staff claims console's reads (6.10, decisions 3–9)

afterAll(closeDb);
beforeEach(async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  setObjectStore(new MemoryObjectStore());
  await truncateAll();
});
afterEach(() => {
  vi.unstubAllEnvs();
  setObjectStore(null);
});

const db = () => getDb();

async function staff(
  roles: ("admin" | "claims_handler")[],
  over: { displayName?: string; staffCode?: string; userId?: string } = {},
) {
  const member = await makeStaff({ roles, displayName: "Sam Patel", ...over });
  const actor = (await resolveActor(db(), member.userId, { twoFactorVerifiedAt: new Date() }))!;
  return { member, actor };
}

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof AuthzError) return e.code;
    throw e;
  }
  return "OK";
}

let n = 0;
/** A sent claim, `minutesAgo` before now, for a fresh customer */
async function sent(over: Parameters<typeof makeClaim>[0] = {}, minutesAgo = 60) {
  n += 1;
  const customer = await makeCustomer({ firstName: "Jane", lastName: `Carter${n}` });
  const policy = await makePolicy({ customerId: customer.id });
  const at = new Date(Date.now() - minutesAgo * 60_000);
  const claim = await makeClaim({
    policyId: policy.id,
    customerId: customer.id,
    submittedAt: at,
    ...over,
  });
  return { customer, policy, claim };
}

const ids = (page: { rows: { id: string }[] }) => page.rows.map((r) => r.id);

describe("staffListClaims", () => {
  it("drafts are never listed, counted or readable", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim: draft } = await sent({ status: "draft", submittedAt: null });
    const file = await makeFile({ claimId: draft.id });
    for (const status of ["open", "received"] as const) {
      expect(ids(await staffListClaims(actor, { owner: "all", status }))).not.toContain(draft.id);
    }
    expect(await staffClaimCounts(actor, {})).toEqual({ unassigned: 0, mine: 0 });
    expect(await codeOf(staffGetClaim(actor, { reference: draft.reference }))).toBe("NOT_FOUND");
    expect(await codeOf(staffListClaimFiles(actor, { reference: draft.reference }))).toBe(
      "NOT_FOUND",
    );
    expect(await codeOf(staffGetFileUrl(actor, { fileId: file.id }))).toBe("NOT_FOUND");
  });

  it("owner filters", async () => {
    const { actor, member } = await staff(["claims_handler"], { staffCode: "H-004" });
    const other = await staff(["claims_handler"], { displayName: "Lee Wong", staffCode: "H-007" });
    const { actor: admin } = await staff(["admin"], { displayName: "Rosa", staffCode: "H-001" });
    const { claim: free } = await sent();
    const { claim: mine } = await sent({ status: "assessing", assignedHandlerId: member.userId });
    const { claim: lees } = await sent({
      status: "assessing",
      assignedHandlerId: other.member.userId,
    });
    const page = (owner: string, a: Actor = actor) =>
      staffListClaims(a, { owner, status: "open" }).then(ids);
    expect(await page("unassigned")).toEqual([free.id]);
    expect(await page("mine")).toEqual([mine.id]);
    expect((await page("all")).sort()).toEqual([free.id, mine.id, lees.id].sort());
    expect(await page("H-007", admin)).toEqual([lees.id]);
    expect(await codeOf(staffListClaims(actor, { owner: "H-007", status: "open" }))).toBe(
      "FORBIDDEN",
    );
    const rows = (await staffListClaims(actor, { owner: "all", status: "open" })).rows;
    expect(rows.find((r) => r.id === lees.id)?.handler).toEqual({
      name: "Lee Wong",
      code: "H-007",
    });
    expect(rows.find((r) => r.id === free.id)?.handler).toBeNull();
  });

  it("status filters and order", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim: older } = await sent({ status: "received" }, 300);
    const { claim: newer } = await sent({ status: "assessing" }, 100);
    const { claim: d1 } = await sent({ status: "declined" }, 400);
    const { claim: d2 } = await sent({ status: "declined" }, 50);
    const { claim: paid } = await sent({ status: "settled" }, 10);
    const list = (status: Parameters<typeof staffListClaims>[1]["status"]) =>
      staffListClaims(actor, { owner: "all", status }).then(ids);
    expect(await list("open")).toEqual([older.id, newer.id]);
    expect(await list("declined")).toEqual([d2.id, d1.id]);
    expect(await list("settled")).toEqual([paid.id]);
    expect(await list("received")).toEqual([older.id]);
  });

  it("keyset paging with equal times", async () => {
    const { actor } = await staff(["claims_handler"]);
    const at = new Date(Date.now() - 3_600_000);
    const made = new Set<string>();
    for (let i = 0; i < 60; i++) made.add((await sent({ submittedAt: at })).claim.id);
    const seen: string[] = [];
    let after: { at: string; id: string } | undefined;
    for (let guard = 0; guard < 5; guard++) {
      const page = await staffListClaims(actor, { owner: "all", status: "open", after });
      seen.push(...ids(page));
      if (!page.next) break;
      after = JSON.parse(JSON.stringify(page.next));
    }
    expect(seen).toHaveLength(60);
    expect(new Set(seen)).toEqual(made);
  });

  it("own claims are left out of list and counts", async () => {
    const customer = await makeCustomer();
    const { actor } = await staff(["admin"], { userId: customer.userId });
    const policy = await makePolicy({ customerId: customer.id });
    const own = await makeClaim({ policyId: policy.id, customerId: customer.id });
    const { claim: theirs } = await sent();
    const listed = ids(await staffListClaims(actor, { owner: "all", status: "open" }));
    expect(listed).toEqual([theirs.id]);
    expect(await staffClaimCounts(actor, {})).toEqual({ unassigned: 1, mine: 0 });
    expect(await codeOf(staffGetClaim(actor, { reference: own.reference }))).toBe(
      "CONFLICT_OF_INTEREST",
    );
  });

  it("flags", async () => {
    const { actor, member } = await staff(["claims_handler"]);
    const { claim: messaged, customer } = await sent();
    await db().insert(claimMessages).values({
      claimId: messaged.id,
      senderKind: "customer",
      senderUserId: customer.userId,
      body: "Is the garage ok?",
    });
    const { claim: filed } = await sent({ status: "assessing", assignedHandlerId: member.userId });
    await db()
      .insert(claimEvents)
      .values([
        {
          claimId: filed.id,
          type: "note",
          visibility: "internal",
          note: "Checked",
          actorUserId: member.userId,
          createdAt: new Date(Date.now() - 120_000),
        },
        {
          claimId: filed.id,
          type: "file_added",
          visibility: "customer",
          note: "photo",
          createdAt: new Date(Date.now() - 60_000),
        },
      ]);
    const { claim: noted } = await sent({ status: "assessing", assignedHandlerId: member.userId });
    await db()
      .insert(claimEvents)
      .values([
        {
          claimId: noted.id,
          type: "file_added",
          visibility: "customer",
          note: "photo",
          createdAt: new Date(Date.now() - 120_000),
        },
        {
          claimId: noted.id,
          type: "note",
          visibility: "internal",
          note: "Seen it",
          actorUserId: member.userId,
          createdAt: new Date(Date.now() - 60_000),
        },
      ]);
    const rows = (await staffListClaims(actor, { owner: "all", status: "open" })).rows;
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(row(messaged.id)).toMatchObject({ newMessage: true, newFiles: false });
    expect(row(filed.id)).toMatchObject({ newMessage: false, newFiles: true });
    expect(row(noted.id)).toMatchObject({ newMessage: false, newFiles: false });
    expect(row(messaged.id).customerName).toMatch(/^Jane Carter/);
  });
});

describe("staffGetClaim", () => {
  it("opening a claim marks customer messages read and audits", async () => {
    const { actor, member } = await staff(["claims_handler"]);
    const { claim, customer } = await sent();
    await db()
      .insert(claimMessages)
      .values([
        { claimId: claim.id, senderKind: "customer", senderUserId: customer.userId, body: "Hi" },
        { claimId: claim.id, senderKind: "staff", senderUserId: member.userId, body: "Hello" },
      ]);
    await staffGetClaim(actor, { reference: claim.reference });
    const messages = await db()
      .select()
      .from(claimMessages)
      .where(eq(claimMessages.claimId, claim.id));
    expect(messages.find((m) => m.senderKind === "customer")?.readAt).not.toBeNull();
    expect(messages.find((m) => m.senderKind === "staff")?.readAt).toBeNull();
    const audits = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, claim.id), eq(auditLog.action, "claim.viewed")));
    expect(audits).toHaveLength(1);
    const rows = (await staffListClaims(actor, { owner: "all", status: "open" })).rows;
    expect(rows[0]?.newMessage).toBe(false);
  });

  it("the view", async () => {
    const { actor, member } = await staff(["claims_handler"], { staffCode: "H-004" });
    const { claim, customer } = await sent({
      status: "assessing",
      assignedHandlerId: member.userId,
    });
    await db()
      .insert(claimEvents)
      .values([
        {
          claimId: claim.id,
          type: "submitted",
          visibility: "customer",
          toStatus: "received",
          actorUserId: customer.userId,
          createdAt: new Date(Date.now() - 300_000),
        },
        {
          claimId: claim.id,
          type: "note",
          visibility: "internal",
          note: "Sam Patel (H-004) picked this up.",
          actorUserId: member.userId,
          createdAt: new Date(Date.now() - 200_000),
        },
      ]);
    await db()
      .insert(claimMessages)
      .values({
        claimId: claim.id,
        senderKind: "staff",
        senderUserId: member.userId,
        body: "Thanks",
        createdAt: new Date(Date.now() - 100_000),
      });
    const view = await staffGetClaim(actor, { reference: claim.reference });
    expect(view).toMatchObject({
      reference: claim.reference,
      status: "assessing",
      isMine: true,
      handler: { name: "Sam Patel", code: "H-004", userId: member.userId },
      customer: { firstName: "Jane" },
      moves: ["approve", "decline"],
    });
    expect(view.customer.email).toContain("@");
    expect(view.policy.compulsoryExcessPence).toBeGreaterThanOrEqual(0);
    expect(view.timeline.map((t) => t.kind)).toEqual(["message", "event", "event"]);
    expect(view.timeline[1]).toMatchObject({
      visibility: "internal",
      by: { name: "Sam Patel", code: "H-004" },
    });
    expect(view.timeline[2]).toMatchObject({ type: "submitted", by: "customer" });
  });
});

describe("staffAssignableHandlers", () => {
  it("lists active staff who can handle claims, with their open claims; handlers are refused", async () => {
    const { actor: admin } = await staff(["admin"], { displayName: "Rosa", staffCode: "H-001" });
    const sam = await staff(["claims_handler"], { staffCode: "H-004" });
    const gone = await staff(["claims_handler"], { displayName: "Lee", staffCode: "H-007" });
    await db()
      .update(staffMembers)
      .set({ deactivatedAt: new Date() })
      .where(eq(staffMembers.userId, gone.member.userId));
    await sent({ status: "assessing", assignedHandlerId: sam.member.userId });
    await sent({ status: "settled", assignedHandlerId: sam.member.userId });
    const list = await staffAssignableHandlers(admin, {});
    expect(list.map((h) => h.code)).toEqual(["H-001", "H-004"]);
    expect(list.find((h) => h.code === "H-004")?.openClaims).toBe(1);
    expect(await codeOf(staffAssignableHandlers(sam.actor, {}))).toBe("FORBIDDEN");
  });
});

// ---- Writes (Tasks 4–7) ----

const ctx = { headers: new Headers() };
const claimRow = async (id: string) =>
  (await db().select().from(claims).where(eq(claims.id, id)))[0]!;
const eventsOf = (id: string) =>
  db().select().from(claimEvents).where(eq(claimEvents.claimId, id)).orderBy(claimEvents.id);
const notesFor = (userId: string) =>
  db().select().from(notifications).where(eq(notifications.userId, userId));
const emailJobs = () => db().select().from(jobs).where(eq(jobs.type, "email.send"));
const auditsFor = (id: string) =>
  db().select().from(auditLog).where(eq(auditLog.entityId, id)).orderBy(auditLog.id);

const assign = (actor: Actor, claimId: string, version: number, key = randomUUID()) =>
  staffAssignClaim(actor, { input: { claimId, version }, idempotencyKey: key }, ctx);
const reassign = (
  actor: Actor,
  claimId: string,
  version: number,
  toUserId: string | null,
  key = randomUUID(),
) => staffReassignClaim(actor, { input: { claimId, version, toUserId }, idempotencyKey: key }, ctx);

describe("staffAssignClaim", () => {
  it("assign to me picks up a received claim", async () => {
    const { actor, member } = await staff(["claims_handler"], { staffCode: "H-004" });
    const { claim, customer } = await sent();
    const result = await assign(actor, claim.id, 1);
    expect(result).toEqual({
      ok: true,
      data: { claimId: claim.id, status: "assessing", version: 2 },
    });
    expect(await claimRow(claim.id)).toMatchObject({
      assignedHandlerId: member.userId,
      status: "assessing",
      version: 2,
    });
    const events = await eventsOf(claim.id);
    expect(events.map((e) => [e.type, e.visibility, e.toStatus])).toEqual([
      ["status_changed", "customer", "assessing"],
      ["note", "internal", null],
    ]);
    expect(events[1]?.note).toBe("Sam Patel (H-004) picked this up.");
    expect(await notesFor(customer.userId)).toMatchObject([
      {
        type: "claim.updated",
        title: "Your claim has an update",
        body: `${claim.reference} is now being assessed.`,
        linkPath: `/account/claims/${claim.reference}`,
      },
    ]);
    const mail = await emailJobs();
    expect(mail).toHaveLength(1);
    expect(mail[0]?.payload).toMatchObject({
      template: "claim_updated",
      params: { reference: claim.reference, status: "being assessed" },
    });
    expect((await auditsFor(claim.id)).map((a) => [a.action, a.changes])).toEqual([
      ["claim.status_changed", { from: "received", to: "assessing" }],
      ["claim.assigned", { from: null, to: "H-004" }],
    ]);
  });

  it("assigning a returned assessing claim keeps its status", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim } = await sent({ status: "assessing" });
    const result = await assign(actor, claim.id, 1);
    expect(result).toMatchObject({ ok: true, data: { status: "assessing", version: 2 } });
    expect((await eventsOf(claim.id)).map((e) => e.type)).toEqual(["note"]);
    expect(await emailJobs()).toHaveLength(0);
  });

  it("a claim someone holds is refused for a handler", async () => {
    const { actor } = await staff(["claims_handler"]);
    const other = await staff(["claims_handler"], { displayName: "Lee Wong" });
    const { claim } = await sent({ status: "assessing", assignedHandlerId: other.member.userId });
    expect(await assign(actor, claim.id, 1)).toMatchObject({
      ok: false,
      error: { message: CLAIM_CHANGED },
    });
    expect(await claimRow(claim.id)).toMatchObject({
      assignedHandlerId: other.member.userId,
      version: 1,
    });
    expect(await eventsOf(claim.id)).toHaveLength(0);
  });

  it("two handlers assigning at once", async () => {
    const a = await staff(["claims_handler"], { staffCode: "H-004" });
    const b = await staff(["claims_handler"], { displayName: "Lee Wong", staffCode: "H-007" });
    const { claim } = await sent();
    const results = await Promise.all([assign(a.actor, claim.id, 1), assign(b.actor, claim.id, 1)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toMatchObject([{ error: { message: CLAIM_CHANGED } }]);
    expect((await eventsOf(claim.id)).filter((e) => e.type === "note")).toHaveLength(1);
    expect((await claimRow(claim.id)).version).toBe(2);
  });

  it("admin reassigns", async () => {
    const { actor: admin } = await staff(["admin"], {
      displayName: "Rosa Alvarez",
      staffCode: "H-001",
    });
    const sam = await staff(["claims_handler"], { staffCode: "H-004" });
    const lee = await staff(["claims_handler"], { displayName: "Lee Wong", staffCode: "H-007" });
    const { claim } = await sent({ status: "assessing", assignedHandlerId: sam.member.userId });
    expect(await reassign(admin, claim.id, 1, lee.member.userId)).toMatchObject({
      ok: true,
      data: { status: "assessing", version: 2 },
    });
    expect((await claimRow(claim.id)).assignedHandlerId).toBe(lee.member.userId);
    expect(await reassign(admin, claim.id, 2, null)).toMatchObject({ ok: true });
    expect((await claimRow(claim.id)).assignedHandlerId).toBeNull();
    const notes = (await eventsOf(claim.id)).map((e) => e.note);
    expect(notes).toEqual([
      "Assigned to Lee Wong (H-007) by Rosa Alvarez (H-001)",
      "Returned to the queue by Rosa Alvarez (H-001)",
    ]);
    expect(
      (await auditsFor(claim.id))
        .filter((a) => a.action === "claim.assigned")
        .map((a) => a.changes),
    ).toEqual([
      { from: "H-004", to: "H-007" },
      { from: "H-007", to: null },
    ]);
    // A deactivated target is refused on the field
    await db()
      .update(staffMembers)
      .set({ deactivatedAt: new Date() })
      .where(eq(staffMembers.userId, lee.member.userId));
    expect(await reassign(admin, claim.id, 3, lee.member.userId)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fields: { toUserId: expect.any(String) } },
    });
    // A handler can't reassign
    expect(await codeOf(reassign(sam.actor, claim.id, 3, sam.member.userId))).toBe("FORBIDDEN");
  });

  it("assigning a received claim through reassign moves it to assessing too", async () => {
    const { actor: admin } = await staff(["admin"], { displayName: "Rosa", staffCode: "H-001" });
    const sam = await staff(["claims_handler"], { staffCode: "H-004" });
    const { claim } = await sent();
    await reassign(admin, claim.id, 1, sam.member.userId);
    expect(await claimRow(claim.id)).toMatchObject({ status: "assessing", version: 2 });
  });

  it("replays answer once", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim } = await sent();
    const key = randomUUID();
    const first = await assign(actor, claim.id, 1, key);
    const second = await assign(actor, claim.id, 1, key);
    expect(second).toEqual(first);
    expect((await eventsOf(claim.id)).filter((e) => e.type === "note")).toHaveLength(1);
  });
});

type MoveInput =
  | { move: "approve" }
  | { move: "decline"; reason: string; explanation: string }
  | { move: "reopen"; note: string };
const move = (actor: Actor, claimId: string, version: number, m: MoveInput, key = randomUUID()) =>
  staffMoveClaim(actor, { input: { claimId, version, ...m }, idempotencyKey: key }, ctx);
const messagesOf = (id: string) =>
  db().select().from(claimMessages).where(eq(claimMessages.claimId, id));
const EXPLAIN = "The repair is quoted at £120, less than your £250 excess.";

describe("staffMoveClaim", () => {
  async function held(status: "assessing" | "declined" | "received" | "settled" = "assessing") {
    const handler = await staff(["claims_handler"]);
    const made = await sent({ status, assignedHandlerId: handler.member.userId });
    return { ...handler, ...made };
  }

  it("approve writes the move, event, bell, email and audit in one transaction", async () => {
    const { actor, claim, customer } = await held();
    expect(await move(actor, claim.id, 1, { move: "approve" })).toEqual({
      ok: true,
      data: { claimId: claim.id, status: "approved", version: 2 },
    });
    expect((await claimRow(claim.id)).status).toBe("approved");
    expect((await eventsOf(claim.id)).map((e) => [e.type, e.fromStatus, e.toStatus])).toEqual([
      ["status_changed", "assessing", "approved"],
    ]);
    expect((await notesFor(customer.userId)).map((n) => n.body)).toEqual([
      `${claim.reference} is now approved.`,
    ]);
    expect(await emailJobs()).toHaveLength(1);
    expect((await auditsFor(claim.id)).map((a) => a.changes)).toEqual([
      { from: "assessing", to: "approved" },
    ]);
  });

  it("decline needs a reason and an explanation", async () => {
    const { actor, claim } = await held();
    const result = await move(actor, claim.id, 1, {
      move: "decline",
      reason: "felt_like_it",
      explanation: "short",
    });
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "VALIDATION",
        fields: { reason: expect.any(String), explanation: expect.any(String) },
      },
    });
    expect(await eventsOf(claim.id)).toHaveLength(0);
  });

  it("decline writes the note, the reason code and a staff message with one bell", async () => {
    const { actor, member, claim, customer } = await held();
    await move(actor, claim.id, 1, {
      move: "decline",
      reason: "below_excess",
      explanation: EXPLAIN,
    });
    expect(await eventsOf(claim.id)).toMatchObject([
      { type: "status_changed", toStatus: "declined", note: EXPLAIN, reason: "below_excess" },
    ]);
    expect(await messagesOf(claim.id)).toMatchObject([
      { senderKind: "staff", senderUserId: member.userId, body: EXPLAIN },
    ]);
    expect((await notesFor(customer.userId)).map((n) => n.type)).toEqual(["claim.updated"]);
    expect((await auditsFor(claim.id)).map((a) => a.changes)).toEqual([
      { from: "assessing", to: "declined", reason: "below_excess" },
    ]);
  });

  it("reopen writes the internal note and moves to assessing", async () => {
    const { actor, member, claim } = await held("declined");
    expect(
      await move(actor, claim.id, 1, { move: "reopen", note: "New quote came in at £600." }),
    ).toMatchObject({ ok: true, data: { status: "assessing" } });
    expect((await eventsOf(claim.id)).map((e) => [e.type, e.visibility, e.note])).toEqual([
      ["status_changed", "customer", null],
      ["note", "internal", "New quote came in at £600."],
    ]);
    expect((await claimRow(claim.id)).assignedHandlerId).toBe(member.userId);
    expect((await emailJobs())[0]?.payload).toMatchObject({ params: { status: "reopened" } });
  });

  it("reopen of a deactivated handler's claim is admin only and unassigns it", async () => {
    const { member, claim } = await held("declined");
    await db()
      .update(staffMembers)
      .set({ deactivatedAt: new Date() })
      .where(eq(staffMembers.userId, member.userId));
    const other = await staff(["claims_handler"], { displayName: "Lee Wong" });
    expect(
      await move(other.actor, claim.id, 1, { move: "reopen", note: "Customer sent new evidence." }),
    ).toMatchObject({ ok: false, error: { message: CLAIM_CHANGED } });
    const { actor: admin } = await staff(["admin"], { displayName: "Rosa" });
    expect(
      await move(admin, claim.id, 1, { move: "reopen", note: "Customer sent new evidence." }),
    ).toMatchObject({ ok: true });
    expect(await claimRow(claim.id)).toMatchObject({
      status: "assessing",
      assignedHandlerId: null,
    });
  });

  it("a refused move writes nothing", async () => {
    const received = await held("received");
    expect(await move(received.actor, received.claim.id, 1, { move: "approve" })).toMatchObject({
      ok: false,
      error: { message: CLAIM_CHANGED },
    });
    const settled = await held("settled");
    expect(await move(settled.actor, settled.claim.id, 1, { move: "approve" })).toMatchObject({
      ok: false,
    });
    expect(await eventsOf(received.claim.id)).toHaveLength(0);
    expect(await eventsOf(settled.claim.id)).toHaveLength(0);
    expect(await emailJobs()).toHaveLength(0);
  });

  it("a stale version writes nothing", async () => {
    const { actor, claim } = await held();
    expect(await move(actor, claim.id, 7, { move: "approve" })).toMatchObject({
      ok: false,
      error: { message: CLAIM_CHANGED },
    });
    expect(await claimRow(claim.id)).toMatchObject({ status: "assessing", version: 1 });
  });

  it("acting on an unassigned claim asks to assign first", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim } = await sent({ status: "assessing" });
    expect(await move(actor, claim.id, 1, { move: "approve" })).toMatchObject({
      ok: false,
      error: { message: ASSIGN_FIRST },
    });
  });

  it("an admin may act on a claim someone else holds", async () => {
    const { claim } = await held();
    const { actor: admin } = await staff(["admin"], { displayName: "Rosa" });
    expect(await move(admin, claim.id, 1, { move: "approve" })).toMatchObject({ ok: true });
    const other = await staff(["claims_handler"], { displayName: "Lee" });
    const second = await held();
    expect(await move(other.actor, second.claim.id, 1, { move: "approve" })).toMatchObject({
      ok: false,
      error: { message: CLAIM_CHANGED },
    });
  });
});

const settle = (
  actor: Actor,
  claimId: string,
  version: number,
  over: Partial<{
    approvedPence: number;
    excessPence: number;
    payeeName: string;
    accountLast4: string;
    expectedOn: string;
  }> = {},
  key = randomUUID(),
) =>
  staffSaveSettlement(
    actor,
    {
      input: {
        claimId,
        version,
        approvedPence: 184_000,
        excessPence: 25_000,
        payeeName: "Grace Lee",
        accountLast4: "4821",
        expectedOn: workingDaysFrom(todayIso(), 3),
        ...over,
      },
      idempotencyKey: key,
    },
    ctx,
  );
const pay = (actor: Actor, claimId: string, version: number, key = randomUUID()) =>
  staffMarkPaid(actor, { input: { claimId, version }, idempotencyKey: key }, ctx);
const settlementOf = async (id: string) =>
  (await db().select().from(claimSettlements).where(eq(claimSettlements.claimId, id)))[0];

describe("settlement", () => {
  async function approved() {
    const handler = await staff(["claims_handler"]);
    const made = await sent({ status: "approved", assignedHandlerId: handler.member.userId });
    return { ...handler, ...made };
  }

  it("recording works out the payout and fills claimed amount once", async () => {
    const { actor, member, claim, customer } = await approved();
    expect(await settle(actor, claim.id, 1)).toMatchObject({
      ok: true,
      data: { status: "approved", version: 2 },
    });
    expect(await settlementOf(claim.id)).toMatchObject({
      approvedAmountPence: 184_000,
      excessPence: 25_000,
      payoutPence: 159_000,
      payeeName: "Grace Lee",
      accountLast4: "4821",
      status: "scheduled",
      approvedBy: member.userId,
    });
    expect((await claimRow(claim.id)).claimedAmountPence).toBe(184_000);
    expect((await eventsOf(claim.id)).map((e) => [e.type, e.visibility])).toEqual([
      ["settlement_scheduled", "customer"],
    ]);
    expect((await notesFor(customer.userId))[0]?.body).toMatch(
      new RegExp(`^Your payout for ${claim.reference} is scheduled for \\d{1,2} [A-Z][a-z]{2}\\.$`),
    );
    expect((await auditsFor(claim.id)).map((a) => [a.action, a.changes])).toEqual([
      [
        "claim.settlement_recorded",
        {
          approved: 184_000,
          excess: 25_000,
          payout: 159_000,
          expectedOn: workingDaysFrom(todayIso(), 3),
        },
      ],
    ]);
  });

  it("payout never below zero", async () => {
    const { actor, claim } = await approved();
    await settle(actor, claim.id, 1, { approvedPence: 10_000, excessPence: 25_000 });
    expect((await settlementOf(claim.id))?.payoutPence).toBe(0);
  });

  it("correcting writes a second event and settlement_updated", async () => {
    const { actor, claim } = await approved();
    await settle(actor, claim.id, 1);
    expect(await settle(actor, claim.id, 2, { approvedPence: 200_000 })).toMatchObject({
      ok: true,
      data: { version: 3 },
    });
    expect((await settlementOf(claim.id))?.payoutPence).toBe(175_000);
    expect((await claimRow(claim.id)).claimedAmountPence).toBe(184_000);
    expect((await eventsOf(claim.id)).map((e) => e.type)).toEqual([
      "settlement_scheduled",
      "settlement_scheduled",
    ]);
    const updated = (await auditsFor(claim.id)).find(
      (a) => a.action === "claim.settlement_updated",
    );
    expect(updated?.changes).toMatchObject({
      before: { approved: 184_000, payout: 159_000 },
      after: { approved: 200_000, payout: 175_000 },
    });
  });

  it("mark as paid settles the claim with one paid bell and the email", async () => {
    const { actor, claim, customer } = await approved();
    await settle(actor, claim.id, 1);
    expect(await pay(actor, claim.id, 2)).toMatchObject({
      ok: true,
      data: { status: "settled", version: 3 },
    });
    expect(await settlementOf(claim.id)).toMatchObject({ status: "paid" });
    expect((await settlementOf(claim.id))?.paidAt).not.toBeNull();
    expect((await eventsOf(claim.id)).map((e) => [e.type, e.toStatus])).toEqual([
      ["settlement_scheduled", null],
      ["settlement_paid", null],
      ["status_changed", "settled"],
    ]);
    const bells = await notesFor(customer.userId);
    expect(bells.map((b) => b.type)).toEqual(["claim.updated", "claim.paid"]);
    expect(bells[1]).toMatchObject({
      title: "Your payout was paid",
      body: `£1,590.00 was paid for ${claim.reference}.`,
    });
    expect(
      (await emailJobs()).map((j) => (j.payload as { params: { status: string } }).params.status),
    ).toEqual(["paid"]);
    expect(
      (await auditsFor(claim.id)).filter((a) => a.action === "claim.paid").map((a) => a.changes),
    ).toEqual([{ payout: 159_000 }]);
  });

  it("mark as paid without a settlement is refused", async () => {
    const { actor, claim } = await approved();
    expect(await pay(actor, claim.id, 1)).toMatchObject({
      ok: false,
      error: { message: CLAIM_CHANGED },
    });
    expect((await claimRow(claim.id)).status).toBe("approved");
  });

  it("a paid settlement can't be edited", async () => {
    const { actor, claim } = await approved();
    await settle(actor, claim.id, 1);
    await pay(actor, claim.id, 2);
    expect(await settle(actor, claim.id, 3)).toMatchObject({
      ok: false,
      error: { message: CLAIM_CHANGED },
    });
  });

  it("a not-fresh session is refused", async () => {
    const handler = await makeStaff({ roles: ["claims_handler"] });
    const stale = (await resolveActor(db(), handler.userId, {
      twoFactorVerifiedAt: new Date(Date.now() - 3 * 3_600_000),
    }))!;
    const { claim } = await sent({ status: "approved", assignedHandlerId: handler.userId });
    expect(await settle(stale, claim.id, 1)).toMatchObject({
      ok: false,
      error: { message: NOT_FRESH },
    });
    expect(await pay(stale, claim.id, 1)).toMatchObject({
      ok: false,
      error: { message: NOT_FRESH },
    });
    expect(await settlementOf(claim.id)).toBeUndefined();
  });

  it("expected date beyond 30 days refused", async () => {
    const { actor, claim } = await approved();
    const far = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    expect(await settle(actor, claim.id, 1, { expectedOn: far })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fields: { expectedOn: expect.any(String) } },
    });
  });
});

const reply = (actor: Actor, claimId: string, body: string, key = randomUUID()) =>
  staffReplyToClaim(actor, { input: { claimId, body }, idempotencyKey: key }, ctx);
const addNote = (actor: Actor, claimId: string, note: string, key = randomUUID()) =>
  staffAddClaimNote(actor, { input: { claimId, note }, idempotencyKey: key }, ctx);

describe("replies and notes", () => {
  it("reply on an unassigned claim is allowed and rings the bell", async () => {
    const { actor, member } = await staff(["claims_handler"]);
    const { claim, customer } = await sent();
    const result = await reply(actor, claim.id, "We’ve got your claim.");
    expect(result).toMatchObject({ ok: true, data: { messageId: expect.any(String) } });
    expect(await messagesOf(claim.id)).toMatchObject([
      { senderKind: "staff", senderUserId: member.userId, body: "We’ve got your claim." },
    ]);
    expect(await notesFor(customer.userId)).toMatchObject([
      {
        type: "claim.message",
        title: "You have a new message",
        body: `Sam Patel replied to ${claim.reference}.`,
      },
    ]);
    expect((await auditsFor(claim.id)).map((a) => a.action)).toEqual(["claim.replied"]);
  });

  it("reply on your own claim is refused", async () => {
    const customer = await makeCustomer();
    const { actor } = await staff(["admin"], { userId: customer.userId });
    const policy = await makePolicy({ customerId: customer.id });
    const own = await makeClaim({ policyId: policy.id, customerId: customer.id });
    expect(await codeOf(reply(actor, own.id, "Hello me"))).toBe("CONFLICT_OF_INTEREST");
    expect(await codeOf(addNote(actor, own.id, "Note to self"))).toBe("CONFLICT_OF_INTEREST");
    expect(await messagesOf(own.id)).toHaveLength(0);
  });

  it("reply on a draft is not found", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim } = await sent({ status: "draft", submittedAt: null });
    expect(await codeOf(reply(actor, claim.id, "Hello"))).toBe("NOT_FOUND");
  });

  it("a note is internal and never reaches the customer's claim page", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim, customer } = await sent();
    expect(await addNote(actor, claim.id, "Called the garage.")).toMatchObject({
      ok: true,
      data: { eventId: expect.any(Number) },
    });
    const customerActor = (await resolveActor(db(), customer.userId))!;
    const page = await getMyClaimPage(customerActor, { reference: claim.reference });
    expect(page.status === "submitted" && page.claim.events.map((e) => e.note)).toEqual([]);
    expect(await notesFor(customer.userId)).toHaveLength(0);
    expect((await auditsFor(claim.id)).map((a) => a.action)).toEqual(["claim.note_added"]);
  });

  it("neither bumps version", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim } = await sent({ status: "assessing" });
    await reply(actor, claim.id, "Hello");
    await addNote(actor, claim.id, "Noted.");
    expect((await claimRow(claim.id)).version).toBe(1);
  });

  it("replays answer once", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim } = await sent();
    const key = randomUUID();
    expect(await reply(actor, claim.id, "Once", key)).toEqual(
      await reply(actor, claim.id, "Once", key),
    );
    expect(await messagesOf(claim.id)).toHaveLength(1);
  });
});

describe("checkpoint 1 fixes", () => {
  it("an admin must assign an unassigned claim before acting on it (decision 10)", async () => {
    const { actor: admin } = await staff(["admin"], { displayName: "Rosa" });
    const { claim } = await sent({ status: "assessing" });
    expect(await move(admin, claim.id, 1, { move: "approve" })).toMatchObject({
      ok: false,
      error: { message: ASSIGN_FIRST },
    });
    expect((await claimRow(claim.id)).status).toBe("assessing");
  });

  it("reassigning to the current holder, or an unassigned claim to the queue, writes nothing", async () => {
    const { actor: admin } = await staff(["admin"], { displayName: "Rosa" });
    const sam = await staff(["claims_handler"]);
    const { claim: held } = await sent({
      status: "assessing",
      assignedHandlerId: sam.member.userId,
    });
    expect(await reassign(admin, held.id, 1, sam.member.userId)).toMatchObject({
      ok: false,
      error: { message: CLAIM_CHANGED },
    });
    const { claim: free } = await sent({ status: "assessing" });
    expect(await reassign(admin, free.id, 1, null)).toMatchObject({ ok: false });
    expect(await eventsOf(held.id)).toHaveLength(0);
    expect(await eventsOf(free.id)).toHaveLength(0);
  });

  it("a claim can't be given to its own policyholder (decision 26)", async () => {
    const { actor: admin } = await staff(["admin"], { displayName: "Rosa" });
    const customer = await makeCustomer();
    await makeStaff({ roles: ["claims_handler"], userId: customer.userId });
    const policy = await makePolicy({ customerId: customer.id });
    const claim = await makeClaim({ policyId: policy.id, customerId: customer.id });
    expect(await reassign(admin, claim.id, 1, customer.userId)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fields: { toUserId: expect.any(String) } },
    });
    expect((await claimRow(claim.id)).assignedHandlerId).toBeNull();
  });

  it("opening a claim marks read only the customer messages it shows", async () => {
    const { actor } = await staff(["claims_handler"]);
    const { claim, customer } = await sent();
    await db().insert(claimMessages).values({
      claimId: claim.id,
      senderKind: "customer",
      senderUserId: customer.userId,
      body: "First",
    });
    const view = await staffGetClaim(actor, { reference: claim.reference });
    expect(view.timeline.filter((t) => t.kind === "message")).toHaveLength(1);
    // A later message stays unread until the next open
    await db().insert(claimMessages).values({
      claimId: claim.id,
      senderKind: "customer",
      senderUserId: customer.userId,
      body: "Second",
    });
    const unread = await db()
      .select()
      .from(claimMessages)
      .where(and(eq(claimMessages.claimId, claim.id), isNull(claimMessages.readAt)));
    expect(unread.map((m) => m.body)).toEqual(["Second"]);
  });
});

describe("preview check fixes", () => {
  it("the page's refresh doesn't write a view each time: one claim.viewed per person per 15 minutes", async () => {
    const { actor } = await staff(["claims_handler"]);
    const other = await staff(["claims_handler"], { displayName: "Lee Wong" });
    const { claim } = await sent();
    await staffGetClaim(actor, { reference: claim.reference });
    await staffGetClaim(actor, { reference: claim.reference });
    await staffGetClaim(other.actor, { reference: claim.reference });
    const views = (await auditsFor(claim.id)).filter((a) => a.action === "claim.viewed");
    expect(views.map((v) => v.actorUserId).sort()).toEqual(
      [actor.userId, other.actor.userId].sort(),
    );
  });

  it("an admin taking a claim over reads as a takeover", async () => {
    const { actor: admin } = await staff(["admin"], { displayName: "DDW", staffCode: "H-011" });
    const lee = await staff(["claims_handler"], { displayName: "E2E staff", staffCode: "H-003" });
    const { claim } = await sent({ status: "approved", assignedHandlerId: lee.member.userId });
    await reassign(admin, claim.id, 1, admin.userId);
    expect((await eventsOf(claim.id)).map((e) => e.note)).toEqual([
      "DDW (H-011) took this over from E2E staff (H-003)",
    ]);
  });
});
