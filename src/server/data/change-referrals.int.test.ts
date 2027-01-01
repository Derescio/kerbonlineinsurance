import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vite-plus/test";

import { resolveActor, type Actor } from "#/server/auth/actor";
import { closeDb, getDb } from "#/server/db/client";
import {
  auditLog,
  jobs,
  notifications,
  policies,
  policyApprovals,
  policyChanges,
  underwritingDecisions,
  vehicles,
} from "#/server/db/schema";
import { HELD_COVER_STAFF, REFERRAL_DECIDED } from "#/features/staff/referrals/types";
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

import {
  staffDecideChangeReferral,
  staffGetChangeReferral,
  staffPreviewChangeReferral,
} from "./change-referrals";
import {
  staffDecideReferral,
  staffGetReferral,
  staffListQueue,
  staffReferralCount,
} from "./referrals";

// Referred policy changes in the staff queue (6.11b, decisions 6 to 9 and 18)

beforeAll(() => {
  // Rating v2 takes effect on 1 Jan 2027, and these prices are v1's: pin a day v1 is in force,
  // before the reference data loads (it picks the active version by today's date)
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  return setUpPolicyWorld();
});
beforeEach(() => resetPolicyWorld());
afterAll(() => {
  vi.useRealTimers();
  return closeDb();
});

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
    // The 15-minute window is compared with rows Postgres stamps with now(), which can't be
    // pinned, so this one runs on the real clock
    vi.useRealTimers();
    onTestFinished(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    });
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

describe("deciding a referred change (6.11b, decision 8)", () => {
  const decide = (
    actor: Actor,
    input: Parameters<typeof staffDecideChangeReferral>[1]["input"],
    key: string = randomUUID(),
  ) => staffDecideChangeReferral(actor, { input, idempotencyKey: key }, ctx);

  async function changeRow(id: string) {
    const [row] = await db().select().from(policyChanges).where(eq(policyChanges.id, id));
    return row!;
  }

  it("approve writes the decision and pending approvals, and no money", async () => {
    const staff = await handler();
    const { changeId, policy } = await sentChange();
    const result = await decide(staff, {
      decision: "approve",
      changeId,
      loadingPercent: 20,
      note: "Checked the licence.",
    });
    expect(result).toMatchObject({ ok: true, data: { changeId, outcome: "approved" } });
    expect(await changeRow(changeId)).toMatchObject({
      status: "approved",
      outcome: "quoted",
      amountPence: 0,
      toVersion: null,
    });
    const decisions = await db()
      .select()
      .from(underwritingDecisions)
      .where(eq(underwritingDecisions.policyChangeId, changeId));
    expect(decisions.at(-1)).toMatchObject({
      outcome: "quoted",
      loadingPercent: 20,
      decidedBy: staff.userId,
      note: "Checked the licence.",
    });
    const approvals = await db()
      .select()
      .from(policyApprovals)
      .where(eq(policyApprovals.policyId, policy.id));
    // Joy is being added: her approval waits under "new" until the change applies
    expect(approvals).toEqual([
      expect.objectContaining({
        reasonCode: "driver_age",
        subject: "driver",
        subjectKey: "new",
        driverId: null,
        loadingPercent: 20,
        liveFrom: null,
      }),
    ]);
    const [stillPolicy] = await db().select().from(policies).where(eq(policies.id, policy.id));
    expect(stillPolicy!.loadingPercent).toBeNull();
    expect(stillPolicy!.version).toBe(1);
  });

  it("decline writes the reason; the bell and the email carry no figure", async () => {
    const staff = await handler();
    const { changeId, actor } = await sentChange();
    const result = await decide(staff, {
      decision: "decline",
      changeId,
      reasonCode: "driver_age",
    });
    expect(result).toMatchObject({ ok: true, data: { outcome: "declined" } });
    expect(await changeRow(changeId)).toMatchObject({
      status: "declined",
      reasonCode: "driver_age",
    });
    const [bell] = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.userId, actor.userId));
    expect(bell).toMatchObject({
      title: "Your change has been reviewed",
      body: "Sorry, we can’t make this change.",
    });
    const [email] = await db()
      .select()
      .from(jobs)
      .where(eq(jobs.idempotencyKey, `change-decided:${changeId}`));
    expect(JSON.stringify(email!.payload)).toContain(
      "A driver’s age means we can’t cover this online",
    );
    // No threshold: not the age line (80) as a number of its own, nor the staff wording. (A bare
    // /80/ also matched a policy reference such as KRB-454680.)
    expect(JSON.stringify(email!.payload)).not.toMatch(/\b80\b|referral line/);
  });

  it("a home reason is refused for a car, and a decided change can't be decided again", async () => {
    const staff = await handler();
    const { changeId } = await sentChange();
    const wrong = await decide(staff, {
      decision: "decline",
      changeId,
      reasonCode: "high_contents_value",
    });
    expect(wrong.ok).toBe(false);
    await decide(staff, { decision: "approve", changeId, loadingPercent: 0 });
    const again = await decide(staff, { decision: "decline", changeId, reasonCode: "driver_age" });
    expect(again).toMatchObject({ ok: false, error: { message: REFERRAL_DECIDED } });
  });

  it("a double submit with one key decides once", async () => {
    const staff = await handler();
    const { changeId } = await sentChange();
    const key = randomUUID();
    const input = { decision: "approve" as const, changeId, loadingPercent: 10 };
    const [a, b] = [await decide(staff, input, key), await decide(staff, input, key)];
    expect(a).toEqual(b);
    const decisions = await db()
      .select()
      .from(underwritingDecisions)
      .where(eq(underwritingDecisions.policyChangeId, changeId));
    expect(decisions.filter((d) => d.decidedBy !== null)).toHaveLength(1);
  });

  it("deciding a stale change withdraws it instead", async () => {
    const staff = await handler();
    const { changeId, policy } = await sentChange();
    // Another change applied meanwhile moved the version on
    await db().update(policies).set({ version: 2 }).where(eq(policies.id, policy.id));
    const result = await decide(staff, { decision: "approve", changeId, loadingPercent: 0 });
    expect(result).toMatchObject({ ok: true, data: { outcome: "withdrawn" } });
    expect(await changeRow(changeId)).toMatchObject({
      status: "withdrawn",
      failureReason: "stale",
    });
  });

  it("the staff member's own policy is refused", async () => {
    const { actor, changeId } = await sentChange();
    await makeStaff({ roles: ["claims_handler"], userId: actor.userId });
    const own = (await resolveActor(db(), actor.userId, { twoFactorVerifiedAt: new Date() }))!;
    await expect(
      decide(own, { decision: "approve", changeId, loadingPercent: 0 }),
    ).rejects.toThrow();
  });
});

describe("final review fixes", () => {
  it("a quote referral for cover the customer now holds shows it, and can't be decided", async () => {
    const staff = await handler();
    const customer = await makeCustomer();
    const { quote, item } = await makeReferral({ customerId: customer.id });
    await makePolicy({ customerId: customer.id });
    await db()
      .update(vehicles)
      .set({ registration: "AB19 CDE" })
      .where(eq(vehicles.quoteItemId, item.id));
    const view = await staffGetReferral(staff, { reference: quote.reference, product: "car" });
    expect(view.heldCover).toBe(true);
    const decided = await staffDecideReferral(
      staff,
      {
        input: { decision: "approve", quoteItemId: item.id, loadingPercent: 0 },
        idempotencyKey: randomUUID(),
      },
      ctx,
    );
    expect(decided).toMatchObject({ ok: false, error: { message: HELD_COVER_STAFF } });
  });

  it("a lapsed policy's waiting change leaves the queue and the badge", async () => {
    const staff = await handler();
    const { policy } = await makeChangeReferral();
    expect(await staffReferralCount(staff, {})).toEqual({ waiting: 1 });
    await db()
      .update(policies)
      .set({ status: "lapsed", lapsedAt: new Date() })
      .where(eq(policies.id, policy.id));
    expect((await staffListQueue(staff, { type: "change" })).rows).toEqual([]);
    expect(await staffReferralCount(staff, {})).toEqual({ waiting: 0 });
  });
});
