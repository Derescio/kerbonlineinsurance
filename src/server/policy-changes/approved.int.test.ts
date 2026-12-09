import { randomUUID } from "node:crypto";

import { and, desc, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { APPROVAL_EXPIRED, CHANGE_GONE, NEEDS_REVIEW } from "#/features/policy-changes/copy";
import { addDays } from "#/features/policy-changes/money";
import { todayIso } from "#/features/quote/schemas/dates";
import { resolveActor, type Actor } from "#/server/auth/actor";
import { staffDecideChangeReferral } from "#/server/data/change-referrals";
import { closeDb, getDb } from "#/server/db/client";
import {
  drivers,
  policies,
  policyApprovals,
  policyChanges,
  policyVersions,
  vehicleCatalogue,
  vehicles,
} from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import {
  boughtCarPolicy,
  presetSubscription,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";
import { getOwnerDb } from "#/test/db";
import { makeStaff } from "#/test/factories";
import { fakeStripe } from "#/test/stripe-fake";

import { completeTopUp, expireTopUp } from "./settle";
import {
  abandonMyPolicyChange,
  confirmMyPolicyChange,
  priceMyApprovedChange,
  priceMyPolicyChange,
  sendMyChangeForReview,
  withdrawMyChange,
} from "./writes";

// Confirming an approved referral (6.11b, decisions 10, 11, 14 and 15): priced for the day with the
// handler's loading, paid through 6.3b's settlement, the approval kept until it's applied or
// expires, and the approvals on the policy from then on.

const stripe = fakeStripe();
const ctx = { headers: new Headers() };
const jobs = { sendEmail: vi.fn(), defer: () => undefined, holdEmails: true };
const NOW = new Date();
const deps = (now: Date = NOW) => ({ now, stripe, jobs });

const joy = (licenceDate = "1960-01-01", dateOfBirth = "1940-01-01") => ({
  kind: "driver_added",
  driver: {
    firstName: "Joy",
    lastName: "Okafor",
    dateOfBirth,
    relationship: "partner",
    status: "employed",
    employmentStatus: "employed",
    occupation: "teacher",
    licenceType: "full_uk",
    licenceDate,
    noClaimsConfirmed: true,
  },
});

beforeAll(() => setUpPolicyWorld());
beforeEach(async () => {
  await resetPolicyWorld();
  stripe.reset();
});
afterAll(() => closeDb());

async function handler(): Promise<Actor> {
  const member = await makeStaff({ roles: ["claims_handler"] });
  return (await resolveActor(getDb(), member.userId, { twoFactorVerifiedAt: new Date() }))!;
}

async function send(actor: Actor, reference: string, change: unknown) {
  const result = await sendMyChangeForReview(
    actor,
    { input: { reference, change }, idempotencyKey: randomUUID() },
    ctx,
    deps(),
  );
  if (!result.ok || result.data.status !== "sent") {
    throw new Error(`not sent: ${JSON.stringify(result)}`);
  }
  return result.data.changeId;
}

async function approve(changeId: string, loadingPercent: number) {
  const result = await staffDecideChangeReferral(
    await handler(),
    { input: { decision: "approve", changeId, loadingPercent }, idempotencyKey: randomUUID() },
    ctx,
  );
  if (!result.ok || result.data.outcome !== "approved") throw new Error("not approved");
}

async function priceApproved(actor: Actor, changeId: string, now: Date = NOW) {
  const result = await priceMyApprovedChange(actor, { input: { changeId } }, ctx, deps(now));
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

async function confirm(actor: Actor, changeId: string) {
  const result = await confirmMyPolicyChange(
    actor,
    { input: { changeId }, idempotencyKey: randomUUID() },
    ctx,
    deps(),
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

async function changeRow(id: string) {
  const [row] = await getDb().select().from(policyChanges).where(eq(policyChanges.id, id));
  return row!;
}

async function policyRow(id: string) {
  const [row] = await getDb().select().from(policies).where(eq(policies.id, id));
  return row!;
}

async function liveOn(policyId: string) {
  return getDb()
    .select()
    .from(policyApprovals)
    .where(and(eq(policyApprovals.policyId, policyId), isNull(policyApprovals.clearedAt)));
}

/** A catalogue car in a referral group (Kerb's catalogue has none this high) */
async function catalogueCar(variant: string, insuranceGroup: number) {
  const [existing] = await getOwnerDb()
    .update(vehicleCatalogue)
    .set({ isActive: true })
    .where(eq(vehicleCatalogue.variant, variant))
    .returning();
  if (existing) return existing;
  const [row] = await getOwnerDb()
    .insert(vehicleCatalogue)
    .values({
      make: "Testmobile",
      model: "Rocket",
      year: 2022,
      variant,
      bodyStyle: "hatchback",
      fuelType: "petrol",
      transmission: "manual",
      doors: 3,
      engineCc: 1998,
      powerBhp: 300,
      insuranceGroup,
      valuePence: 3_000_000,
    })
    .returning();
  return row!;
}

const newCar = (catalogueVariantId: string) => ({
  kind: "car_replaced",
  catalogueVariantId,
  registration: null,
  currentMileage: 9_000,
});

describe("confirming an approved change", () => {
  it("annual: pays the loaded difference by top-up; the approval goes live on Joy's row", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);

    const priced = await priceApproved(actor, changeId);
    if (priced.status !== "priced") throw new Error(`not priced: ${priced.status}`);
    expect(priced.settlement).toBe("charge");
    expect(await changeRow(priced.changeId)).toMatchObject({
      status: "priced",
      approvedChangeId: changeId,
    });
    expect(await confirm(actor, priced.changeId)).toMatchObject({ status: "pay" });

    const { stripeSessionId } = await changeRow(priced.changeId);
    stripe.set("checkout.sessions.retrieve", stripeSessionId!, {
      object: "checkout.session",
      status: "complete",
      payment_status: "paid",
      amount_total: priced.amountPence,
      payment_intent: "pi_topup_1",
      metadata: { kerb_env: "local", policy_change_id: priced.changeId },
    });
    await completeTopUp(stripeSessionId!, { stripe, now: NOW, jobs });

    expect(await changeRow(priced.changeId)).toMatchObject({ status: "applied", toVersion: 2 });
    expect(await changeRow(changeId)).toMatchObject({ status: "applied", toVersion: 2 });
    expect((await policyRow(policy.id)).loadingPercent).toBe(20);
    const [joyRow] = await getDb()
      .select()
      .from(drivers)
      .where(and(eq(drivers.quoteItemId, policy.quoteItemId), eq(drivers.firstName, "Joy")));
    expect(await liveOn(policy.id)).toEqual([
      expect.objectContaining({
        reasonCode: "driver_age",
        subject: "driver",
        driverId: joyRow!.id,
        subjectKey: joyRow!.id,
        loadingPercent: 20,
      }),
    ]);
    const [latest] = await getDb()
      .select()
      .from(policyVersions)
      .where(eq(policyVersions.policyId, policy.id))
      .orderBy(desc(policyVersions.version))
      .limit(1);
    expect(latest!.snapshot).toMatchObject({ underwriting: { loadingPercent: 20 } });
  });

  it("the loading raises what the customer pays", async () => {
    const a = await boughtCarPolicy();
    const b = await boughtCarPolicy();
    const atZero = await send(a.actor, a.policy.reference, joy());
    const atFifty = await send(b.actor, b.policy.reference, joy());
    await approve(atZero, 0);
    await approve(atFifty, 50);
    const plain = await priceApproved(a.actor, atZero);
    const loaded = await priceApproved(b.actor, atFifty);
    if (plain.status !== "priced" || loaded.status !== "priced") throw new Error("not priced");
    expect(loaded.amountPence).toBeGreaterThan(plain.amountPence);
  });

  it("monthly: the instalments change and the change applies at Confirm", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    await presetSubscription(stripe, policy.quoteId);
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);
    const priced = await priceApproved(actor, changeId);
    if (priced.status !== "priced") throw new Error("not priced");
    expect(priced.settlement).toBe("instalments");
    expect(await confirm(actor, priced.changeId)).toEqual({ status: "applied" });
    expect(await changeRow(changeId)).toMatchObject({ status: "applied" });
  });
});

describe("the approval waits until it's applied or expires", () => {
  it("closing the dialog keeps the approval", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);
    const priced = await priceApproved(actor, changeId);
    if (priced.status !== "priced") throw new Error("not priced");
    await abandonMyPolicyChange(actor, { input: { changeId: priced.changeId } }, ctx, deps());
    expect(await changeRow(priced.changeId)).toMatchObject({ status: "abandoned" });
    expect(await changeRow(changeId)).toMatchObject({ status: "approved" });
    expect((await priceApproved(actor, changeId)).status).toBe("priced");
  });

  it("PRICE_CHANGED keeps the approval", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);
    const priced = await priceApproved(actor, changeId);
    if (priced.status !== "priced") throw new Error("not priced");
    // As if the dialog's price were a day old
    await getDb()
      .update(policyChanges)
      .set({ amountPence: priced.amountPence + 1 })
      .where(eq(policyChanges.id, priced.changeId));
    expect(await confirm(actor, priced.changeId)).toMatchObject({ status: "refused" });
    expect(await changeRow(changeId)).toMatchObject({ status: "approved" });
  });

  it("an expired top-up checkout keeps the approval", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);
    const priced = await priceApproved(actor, changeId);
    if (priced.status !== "priced") throw new Error("not priced");
    await confirm(actor, priced.changeId);
    const { stripeSessionId } = await changeRow(priced.changeId);
    await withTx(getDb(), (tx) => expireTopUp(tx, stripeSessionId!));
    expect(await changeRow(priced.changeId)).toMatchObject({ status: "abandoned" });
    expect(await changeRow(changeId)).toMatchObject({ status: "approved" });
  });

  it("expires 30 days after the decision", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);
    const later = new Date(`${addDays(todayIso(NOW), 31)}T12:00:00Z`);
    expect(await priceApproved(actor, changeId, later)).toEqual({
      status: "refused",
      message: APPROVAL_EXPIRED,
    });
    expect(await changeRow(changeId)).toMatchObject({
      status: "abandoned",
      failureReason: "expired",
    });
  });
});

describe("an approval that no longer stands (checkpoint review 2)", () => {
  it("a priced confirm on a withdrawn approval is refused, and nothing is applied", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);
    const priced = await priceApproved(actor, changeId);
    if (priced.status !== "priced") throw new Error("not priced");
    await withdrawMyChange(actor, { input: { changeId } }, ctx);
    expect(await confirm(actor, priced.changeId)).toEqual({
      status: "refused",
      message: CHANGE_GONE,
    });
    expect(await changeRow(changeId)).toMatchObject({ status: "withdrawn" });
    expect((await policyRow(policy.id)).version).toBe(1);
  });

  it("a top-up paid after the approval was withdrawn is refunded, and nothing is applied", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);
    const priced = await priceApproved(actor, changeId);
    if (priced.status !== "priced") throw new Error("not priced");
    await confirm(actor, priced.changeId);
    await withdrawMyChange(actor, { input: { changeId } }, ctx);
    const { stripeSessionId } = await changeRow(priced.changeId);
    stripe.set("checkout.sessions.retrieve", stripeSessionId!, {
      object: "checkout.session",
      status: "complete",
      payment_status: "paid",
      amount_total: priced.amountPence,
      payment_intent: "pi_topup_gone",
      metadata: { kerb_env: "local", policy_change_id: priced.changeId },
    });
    await completeTopUp(stripeSessionId!, { stripe, now: NOW, jobs });
    expect(await changeRow(priced.changeId)).toMatchObject({
      status: "failed",
      failureReason: "approval_gone",
    });
    expect((await policyRow(policy.id)).version).toBe(1);
  });

  it("an expired approval doesn't block sending the change again", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const changeId = await send(actor, policy.reference, joy());
    await approve(changeId, 20);
    const later = new Date(`${addDays(todayIso(NOW), 31)}T12:00:00Z`);
    const again = await sendMyChangeForReview(
      actor,
      { input: { reference: policy.reference, change: joy() }, idempotencyKey: randomUUID() },
      ctx,
      deps(later),
    );
    expect(again).toMatchObject({ ok: true, data: { status: "sent" } });
    expect(await changeRow(changeId)).toMatchObject({
      status: "abandoned",
      failureReason: "expired",
    });
  });
});

describe("what an approval accepts", () => {
  it("a change that trips two rules confirms without re-referring", async () => {
    const { actor, policy } = await boughtCarPolicy();
    // Group 30: a driver with a new licence on it is referred (refer_new_licence_group_min 25)
    await getOwnerDb()
      .update(vehicles)
      .set({ insuranceGroup: 30 })
      .where(eq(vehicles.quoteItemId, policy.quoteItemId));
    const changeId = await send(actor, policy.reference, joy(todayIso(NOW)));
    await approve(changeId, 10);
    const pending = await getDb()
      .select()
      .from(policyApprovals)
      .where(eq(policyApprovals.sourceChangeId, changeId));
    expect(pending.map((a) => a.reasonCode).sort()).toEqual([
      "driver_age",
      "new_licence_high_group",
    ]);
    expect((await priceApproved(actor, changeId)).status).toBe("priced");
  });

  it("a driver accepted for their age stays accepted after a birthday", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const tomorrow = addDays(todayIso(NOW), 1);
    const born = `${Number(tomorrow.slice(0, 4)) - 86}${tomorrow.slice(4)}`;
    const changeId = await send(actor, policy.reference, joy("1960-01-01", born));
    await approve(changeId, 20);
    const dayAfter = new Date(`${addDays(todayIso(NOW), 2)}T12:00:00Z`);
    expect((await priceApproved(actor, changeId, dayAfter)).status).toBe("priced");
  });

  it("a rule the handler didn't see (the car's group rose) offers review again", async () => {
    const { actor, policy } = await boughtCarPolicy();
    const rocket = await catalogueCar("Group 46 test car", 46);
    const changeId = await send(actor, policy.reference, newCar(rocket.id));
    await approve(changeId, 20);
    // The catalogue re-bands the car above the group the handler approved
    await getOwnerDb()
      .update(vehicleCatalogue)
      .set({ insuranceGroup: 49 })
      .where(eq(vehicleCatalogue.id, rocket.id));
    try {
      const result = await priceApproved(actor, changeId);
      expect(result).toMatchObject({ status: "review", message: NEEDS_REVIEW });
      expect(await changeRow(changeId)).toMatchObject({
        status: "abandoned",
        failureReason: "referred_again",
      });
    } finally {
      await getOwnerDb()
        .update(vehicleCatalogue)
        .set({ insuranceGroup: 46 })
        .where(eq(vehicleCatalogue.id, rocket.id));
    }
  });

  it("replacing the approved car clears its approval and the loading; another high group refers again", async () => {
    // Monthly, so each change applies at Confirm (the difference goes into the instalments)
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    await presetSubscription(stripe, policy.quoteId);
    const rocket = await catalogueCar("Group 46 test car", 46);
    const changeId = await send(actor, policy.reference, newCar(rocket.id));
    await approve(changeId, 20);
    const priced = await priceApproved(actor, changeId);
    if (priced.status !== "priced") throw new Error("not priced");
    expect(await confirm(actor, priced.changeId)).toEqual({ status: "applied" });
    expect((await policyRow(policy.id)).loadingPercent).toBe(20);
    expect((await liveOn(policy.id)).map((a) => a.reasonCode)).toEqual(["high_insurance_group"]);

    // Another group-48 car: the approval was for the Rocket, so this one refers again
    const other = await catalogueCar("Group 48 test car", 48);
    const again = await priceMyPolicyChange(
      actor,
      { input: { reference: policy.reference, change: newCar(other.id) } },
      ctx,
      deps(),
    );
    expect(again).toMatchObject({ ok: true, data: { status: "review" } });

    // Back to an ordinary car: the Rocket's approval and the loading go. (The Stripe fake's
    // subscription is set up again: it doesn't keep the first change's price.)
    await presetSubscription(stripe, policy.quoteId);
    const [golf] = await getOwnerDb()
      .select()
      .from(vehicleCatalogue)
      .where(and(eq(vehicleCatalogue.make, "Volkswagen"), eq(vehicleCatalogue.model, "Golf")))
      .limit(1);
    const back = await priceMyPolicyChange(
      actor,
      { input: { reference: policy.reference, change: newCar(golf!.id) } },
      ctx,
      deps(),
    );
    if (!back.ok || back.data.status !== "priced") throw new Error("not priced");
    expect(await confirm(actor, back.data.changeId)).toEqual({ status: "applied" });
    expect((await policyRow(policy.id)).loadingPercent).toBeNull();
    expect(await liveOn(policy.id)).toEqual([]);
  });
});
