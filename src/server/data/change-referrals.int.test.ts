import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveActor, type Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import { auditLog, policyChanges, vehicles } from "#/server/db/schema";
import { sendMyChangeForReview } from "#/server/policy-changes/writes";
import { boughtCarPolicy, resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import {
  makeChangeReferral,
  makeCustomer,
  makePolicy,
  makeReferral,
  makeStaff,
} from "#/test/factories";
import { fakeStripe } from "#/test/stripe-fake";

import { staffGetChangeReferral, staffPreviewChangeReferral } from "./change-referrals";
import { staffListQueue, staffReferralCount } from "./referrals";

// Referred policy changes in the staff queue (6.11b, decisions 6 to 9 and 18)

beforeAll(() => setUpPolicyWorld());
beforeEach(() => resetPolicyWorld());
afterAll(() => closeDb());

const db = () => getDb();
const ctx = { headers: new Headers() };
const deps = {
  stripe: fakeStripe(),
  jobs: { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true },
};

/** Joy, 86 this year: the driver_age rule refers her (refer_age_min 80 on car v1) */
const OLD_DRIVER = {
  kind: "driver_added",
  driver: {
    firstName: "Joy",
    lastName: "Okafor",
    dateOfBirth: "1940-01-01",
    relationship: "partner",
    status: "employed",
    employmentStatus: "employed",
    occupation: "teacher",
    licenceType: "full_uk",
    licenceDate: "1960-01-01",
    noClaimsConfirmed: true,
  },
};

async function handler(): Promise<Actor> {
  const member = await makeStaff({
    roles: ["claims_handler"],
    displayName: "Sam Patel",
    staffCode: "H-004",
  });
  return (await resolveActor(db(), member.userId, { twoFactorVerifiedAt: new Date() }))!;
}

/** A bought car policy with Joy sent for review */
async function sentChange() {
  const { actor, policy } = await boughtCarPolicy();
  const result = await sendMyChangeForReview(
    actor,
    { input: { reference: policy.reference, change: OLD_DRIVER }, idempotencyKey: randomUUID() },
    ctx,
    deps,
  );
  if (!result.ok || result.data.status !== "sent") throw new Error("not sent");
  return { actor, policy, changeId: result.data.changeId };
}

describe("the queue with policy changes", () => {
  it("merges quotes and changes oldest first, and pages without repeats or gaps", async () => {
    const staff = await handler();
    const made: string[] = [];
    for (let i = 0; i < 14; i++) {
      made.push((await makeReferral()).item.id);
      made.push((await makeChangeReferral()).change.id);
    }
    const first = await staffListQueue(staff, {});
    expect(first.rows).toHaveLength(25);
    const second = await staffListQueue(staff, { after: first.next! });
    expect(second.next).toBeNull();
    const ids = [...first.rows, ...second.rows].map((r) =>
      r.kind === "change" ? r.changeId : r.quoteItemId,
    );
    expect(ids).toEqual(made);
    expect(first.rows.filter((r) => r.kind === "change")).not.toHaveLength(0);
  });

  it("type filters to changes or quotes", async () => {
    const staff = await handler();
    const { item } = await makeReferral();
    const { change } = await makeChangeReferral();
    const changes = await staffListQueue(staff, { type: "change" });
    expect(changes.rows.map((r) => r.kind)).toEqual(["change"]);
    expect(changes.rows[0]).toMatchObject({ changeId: change.id, summary: "Change cover to Plus" });
    const quotes = await staffListQueue(staff, { type: "quote" });
    expect(quotes.rows).toEqual([expect.objectContaining({ quoteItemId: item.id })]);
  });

  it("refused price checks never appear", async () => {
    const staff = await handler();
    const { policy } = await makeChangeReferral();
    await db()
      .update(policyChanges)
      .set({ status: "refused" })
      .where(eq(policyChanges.policyId, policy.id));
    expect((await staffListQueue(staff, {})).rows).toEqual([]);
    expect(await staffReferralCount(staff, {})).toEqual({ waiting: 0 });
  });

  it("a quote for cover the customer now holds is left out of the list and the count", async () => {
    const staff = await handler();
    const customer = await makeCustomer();
    const { item } = await makeReferral({ customerId: customer.id });
    expect(await staffReferralCount(staff, {})).toEqual({ waiting: 1 });
    // They've since bought cover for the same car (the factory's policies are AB19 CDE)
    await makePolicy({ customerId: customer.id });
    await db()
      .update(vehicles)
      .set({ registration: "ab19cde" })
      .where(eq(vehicles.quoteItemId, item.id));
    expect((await staffListQueue(staff, {})).rows).toEqual([]);
    expect(await staffReferralCount(staff, {})).toEqual({ waiting: 0 });
  });

  it("counts a waiting change in the badge", async () => {
    const staff = await handler();
    await makeChangeReferral();
    expect(await staffReferralCount(staff, {})).toEqual({ waiting: 1 });
  });

  it("a change row carries the policy's year now and with the change", async () => {
    const staff = await handler();
    const { policy } = await sentChange();
    const [row] = (await staffListQueue(staff, { type: "change" })).rows;
    expect(row).toMatchObject({
      kind: "change",
      policyReference: policy.reference,
      summary: "Add driver: partner",
      reasonCode: "driver_age",
    });
    if (row?.kind !== "change") throw new Error("not a change");
    expect(row.nowPence).toBeGreaterThan(0);
    expect(row.afterPence).toBeGreaterThan(0);
    expect(row.staffReason).toBe("Driver age at or above the referral line");
  });
});

describe("the change page", () => {
  it("shows the change beside the policy, priced for today", async () => {
    const staff = await handler();
    const { changeId } = await sentChange();
    const view = await staffGetChangeReferral(staff, { id: changeId });
    expect(view).toMatchObject({
      status: "referred",
      summary: "Add driver: partner",
      reasonCode: "driver_age",
      canApprove: true,
      approvedLoading: null,
      confirmBy: null,
    });
    expect(view.change.asked[0]).toMatch(/^Add Joy Okafor/);
    expect(view.price!.ratingVersion).toBe("car v1");
    expect(view.price!.afterPence).toBeGreaterThanOrEqual(view.price!.nowPence);
    expect(view.history).toEqual([
      expect.objectContaining({ by: "rater", outcome: "referred", reasonCode: "driver_age" }),
    ]);
  });

  it("the preview prices with the loading and writes nothing", async () => {
    const staff = await handler();
    const { changeId, policy } = await sentChange();
    const before = await db()
      .select()
      .from(policyChanges)
      .where(eq(policyChanges.policyId, policy.id));
    const plain = await staffPreviewChangeReferral(staff, { changeId, loadingPercent: 0 });
    const loaded = await staffPreviewChangeReferral(staff, { changeId, loadingPercent: 20 });
    expect(loaded!.afterPence).toBeGreaterThan(plain!.afterPence);
    // The policy as it stands carries no loading: only the side with the change moves
    expect(loaded!.nowPence).toBe(plain!.nowPence);
    expect(
      await db().select().from(policyChanges).where(eq(policyChanges.policyId, policy.id)),
    ).toEqual(before);
  });

  it("writes one referral.change_viewed per person per 15 minutes", async () => {
    const staff = await handler();
    const { changeId } = await sentChange();
    await staffGetChangeReferral(staff, { id: changeId });
    await staffGetChangeReferral(staff, { id: changeId });
    const views = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "referral.change_viewed"), eq(auditLog.entityId, changeId)));
    expect(views).toHaveLength(1);
  });

  it("refuses the staff member's own policy", async () => {
    const { actor, changeId } = await sentChange();
    await makeStaff({ roles: ["claims_handler"], userId: actor.userId });
    const own = (await resolveActor(db(), actor.userId, { twoFactorVerifiedAt: new Date() }))!;
    await expect(staffGetChangeReferral(own, { id: changeId })).rejects.toThrow();
    expect((await staffListQueue(own, {})).rows).toEqual([]);
  });
});
