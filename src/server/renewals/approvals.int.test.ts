import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { backfillApprovals } from "#/server/data/referral-rows";
import { closeDb, getDb } from "#/server/db/client";
import {
  customers,
  drivers,
  policies,
  policyApprovals,
  quoteItemFactors,
  quoteItems,
  underwritingDecisions,
  vehicles,
} from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { priceMyPolicyChange } from "#/server/policy-changes/writes";
import { boughtCarPolicy, resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import { getOwnerDb } from "#/test/db";
import { makeStaff } from "#/test/factories";
import { fakeStripe } from "#/test/stripe-fake";

import { chargeRenewal } from "./charge";
import { offerRenewal } from "./offer";
import { purchaseRenewal } from "./purchase-renewal";

// An underwriter's approval on a bought policy (6.11b, decisions 16 and 16b): from a quote a
// handler approved, through the backfill for policies bought before 6.11b, and into the renewal.
// The bought policies run 2026-11-20 to 2027-11-19: offered on 2027-10-21, charged on 2027-11-17.

const OFFER_AT = new Date("2027-10-21T09:00:00Z");
const PAY_AT = new Date("2027-11-17T03:00:00Z");
const stripe = fakeStripe();

beforeAll(() => setUpPolicyWorld());
beforeEach(async () => {
  await resetPolicyWorld();
  stripe.reset();
});
afterAll(closeDb);

/** A bought Golf a handler approved as a group-47 car at +20%, as if bought from that referral */
async function approvedHighGroup() {
  const bought = await boughtCarPolicy();
  await getOwnerDb()
    .update(vehicles)
    .set({ insuranceGroup: 47 })
    .where(eq(vehicles.quoteItemId, bought.policy.quoteItemId));
  const staff = await makeStaff({ roles: ["claims_handler"] });
  await getDb().insert(underwritingDecisions).values({
    quoteItemId: bought.policy.quoteItemId,
    outcome: "quoted",
    loadingPercent: 20,
    decidedBy: staff.userId,
  });
  return { ...bought, staffUserId: staff.userId };
}

const liveOn = (policyId: string) =>
  getDb()
    .select()
    .from(policyApprovals)
    .where(and(eq(policyApprovals.policyId, policyId), isNull(policyApprovals.clearedAt)));

async function policyRow(id: string) {
  const [row] = await getDb().select().from(policies).where(eq(policies.id, id));
  return row!;
}

describe("a policy from an approved quote", () => {
  it("the backfill writes the approval and the loading once, and is safe to run again", async () => {
    const { policy } = await approvedHighGroup();
    expect(await backfillApprovals(getDb(), OFFER_AT)).toBe(1);
    expect(await backfillApprovals(getDb(), OFFER_AT)).toBe(0);
    expect((await policyRow(policy.id)).loadingPercent).toBe(20);
    expect(await liveOn(policy.id)).toEqual([
      expect.objectContaining({
        reasonCode: "high_insurance_group",
        subject: "vehicle",
        approvedFigure: 47,
        loadingPercent: 20,
      }),
    ]);
  });

  it("then prices a later change without referring, with the loading", async () => {
    const { actor, policy } = await approvedHighGroup();
    await backfillApprovals(getDb(), OFFER_AT);
    const result = await priceMyPolicyChange(
      actor,
      {
        input: {
          reference: policy.reference,
          change: {
            kind: "cover",
            coverLevel: "comprehensive",
            addons: [],
            voluntaryExcessPence: 25_000,
          },
        },
      },
      { headers: new Headers() },
      { now: new Date("2027-02-20T10:00:00Z"), stripe },
    );
    expect(result).toMatchObject({ ok: true, data: { status: "priced" } });
  });

  it("an ordinary bought policy gets nothing", async () => {
    await boughtCarPolicy();
    expect(await backfillApprovals(getDb(), OFFER_AT)).toBe(0);
  });
});

describe("the renewal", () => {
  it("prices with the loading and offers", async () => {
    const { policy } = await approvedHighGroup();
    await backfillApprovals(getDb(), OFFER_AT);
    const result = await withTx(getDb(), (tx) => offerRenewal(tx, policy.id, OFFER_AT));
    expect(result.status).toBe("offered");
    const [item] = await getDb()
      .select()
      .from(quoteItems)
      .where(eq(quoteItems.renewalOfPolicyId, policy.id));
    const factors = await getDb()
      .select()
      .from(quoteItemFactors)
      .where(eq(quoteItemFactors.quoteItemId, item!.id));
    expect(factors).toContainEqual(
      expect.objectContaining({ factor: "underwriter_loading", inputValue: "+20%" }),
    );
  });

  it("a car above the approved figure gets no offer", async () => {
    const { policy } = await approvedHighGroup();
    await backfillApprovals(getDb(), OFFER_AT);
    await getOwnerDb()
      .update(vehicles)
      .set({ insuranceGroup: 48 })
      .where(eq(vehicles.quoteItemId, policy.quoteItemId));
    const result = await withTx(getDb(), (tx) => offerRenewal(tx, policy.id, OFFER_AT));
    expect(result).toEqual({ status: "skipped", why: "not_quoted" });
  });

  it("the renewed policy keeps a named driver's approval, on its own driver row", async () => {
    const bought = await boughtCarPolicy();
    const { policy } = bought;
    // An 84-year-old named driver a handler accepted (refer_age_min 80)
    await getOwnerDb().insert(drivers).values({
      quoteItemId: policy.quoteItemId,
      isMain: false,
      firstName: "Joy",
      lastName: "Okafor",
      dateOfBirth: "1943-03-01",
      relationship: "partner",
      occupation: "retired",
      licenceYears: 50,
      noClaimsYears: 0,
    });
    const staff = await makeStaff({ roles: ["claims_handler"] });
    await getDb().insert(underwritingDecisions).values({
      quoteItemId: policy.quoteItemId,
      outcome: "quoted",
      loadingPercent: 15,
      decidedBy: staff.userId,
    });
    await backfillApprovals(getDb(), OFFER_AT);
    expect((await liveOn(policy.id)).map((a) => a.reasonCode)).toEqual(["driver_age"]);

    await getDb()
      .update(customers)
      .set({ stripeCustomerId: "cus_maya" })
      .where(eq(customers.id, policy.customerId));
    stripe.set("paymentMethods.list", "pm_maya", {
      customer: "cus_maya",
      card: { brand: "visa", last4: "4242" },
    });
    const offered = await withTx(getDb(), (tx) => offerRenewal(tx, policy.id, OFFER_AT));
    if (offered.status !== "offered") throw new Error(`not offered: ${offered.why}`);
    const paid = await chargeRenewal(offered.quoteId, { stripe, now: PAY_AT });
    if (paid.status !== "paid") throw new Error(`not paid: ${paid.status}`);
    await withTx(getDb(), (tx) =>
      purchaseRenewal(tx, { quoteId: offered.quoteId, paid, consentAt: OFFER_AT, now: PAY_AT }),
    );

    const [renewed] = await getDb()
      .select()
      .from(policies)
      .where(eq(policies.renewalOfPolicyId, policy.id));
    const [newJoy] = await getDb()
      .select()
      .from(drivers)
      .where(and(eq(drivers.quoteItemId, renewed!.quoteItemId), eq(drivers.firstName, "Joy")));
    expect(renewed!.loadingPercent).toBe(15);
    expect(await liveOn(renewed!.id)).toEqual([
      expect.objectContaining({
        reasonCode: "driver_age",
        subject: "driver",
        driverId: newJoy!.id,
        subjectKey: newJoy!.id,
      }),
    ]);
  });
});
