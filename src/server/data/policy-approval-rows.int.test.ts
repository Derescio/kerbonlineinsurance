import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { getRatingTables } from "#/server/data/reference";
import { closeDb, getDb } from "#/server/db/client";
import {
  drivers,
  policyChanges,
  policyVersions,
  underwritingDecisions,
  vehicles,
} from "#/server/db/schema";
import { withTx, type Tx } from "#/server/db/tx";
import { priceChange } from "#/server/policy-changes/price";
import { boughtCarPolicy, resetPolicyWorld, setUpPolicyWorld } from "#/test/bought-policy";
import { getOwnerDb } from "#/test/db";

import {
  clearApprovals,
  insertApprovals,
  liveApprovals,
  syncLoading,
  vehicleKey,
} from "./policy-approval-rows";
import { loadPolicyForChange } from "./policy-change-rows";
import { writeVersion } from "./policy-version-rows";

// A policy's approvals (6.11b, decisions 14 and 15): pending ones don't price, live ones let a
// later change price without referring, and the loading follows the newest live approval.

const TODAY = "2027-02-20";
const NOW = new Date("2027-02-20T10:00:00Z");
const PARTNER = {
  firstName: "Arjun",
  lastName: "Patel",
  dateOfBirth: "1989-11-02",
  relationship: "partner",
  employmentStatus: "employed",
  occupation: "teacher",
  licenceType: "full_uk",
  licenceDate: "2015-06-01",
  noClaimsConfirmed: true,
} as const;

beforeAll(() => setUpPolicyWorld());
beforeEach(resetPolicyWorld);
afterAll(closeDb);

/** A bought Golf, turned into a group-47 car as if a handler had approved it */
async function highGroupPolicy() {
  const { actor, policy } = await boughtCarPolicy();
  await getOwnerDb()
    .update(vehicles)
    .set({ insuranceGroup: 47 })
    .where(eq(vehicles.quoteItemId, policy.quoteItemId));
  const [vehicle] = await getDb()
    .select()
    .from(vehicles)
    .where(eq(vehicles.quoteItemId, policy.quoteItemId));
  const [decision] = await getDb()
    .insert(underwritingDecisions)
    .values({ quoteItemId: policy.quoteItemId, outcome: "quoted", loadingPercent: 20 })
    .returning();
  return { actor, policy, key: vehicleKey(vehicle!), decisionId: decision!.id };
}

const carApproval = (key: string, figure = 47) => ({
  reasonCode: "high_insurance_group" as const,
  subject: "vehicle" as const,
  subjectKey: key,
  driverId: null,
  approvedFigure: figure,
});

/** Any change row: something for a clearing or a version to point at */
async function refusedChange(policy: { id: string; customerId: string }): Promise<string> {
  const [row] = await getDb()
    .insert(policyChanges)
    .values({
      policyId: policy.id,
      customerId: policy.customerId,
      kind: "driver_removed",
      request: {},
      fromVersion: 1,
      oldAnnualPence: 1,
      newAnnualPence: 1,
      priceBeforePence: 0,
      priceAfterPence: 0,
      outcome: "referred",
      reasonCode: "driver_age",
      settlement: "none",
      amountPence: 0,
      status: "refused",
    })
    .returning({ id: policyChanges.id });
  return row!.id;
}

async function addPartner(policyId: string) {
  return withTx(getDb(), async (tx: Tx) => {
    const stored = (await loadPolicyForChange(tx, policyId))!;
    const tables = await getRatingTables(tx, stored.ratingVersionId);
    return priceChange(stored, { kind: "driver_added", driver: PARTNER }, tables, TODAY);
  });
}

describe("policy approvals", () => {
  it("pending approvals don't price until live", async () => {
    const { policy, key, decisionId } = await highGroupPolicy();
    await withTx(getDb(), (tx) =>
      insertApprovals(tx, policy.id, [carApproval(key)], {
        decisionId,
        loadingPercent: 20,
        sourceChangeId: null,
        liveFrom: null,
      }),
    );
    expect(await addPartner(policy.id)).toMatchObject({
      outcome: "referred",
      reasonCode: "high_insurance_group",
      side: "before",
    });
  });

  it("a live approval lets a later change price without referring, both sides loaded", async () => {
    const { policy, key, decisionId } = await highGroupPolicy();
    await withTx(getDb(), async (tx) => {
      await insertApprovals(tx, policy.id, [carApproval(key)], {
        decisionId,
        loadingPercent: 20,
        sourceChangeId: null,
        liveFrom: NOW,
      });
      await syncLoading(tx, policy.id);
    });
    const [loaded, unloaded] = await withTx(getDb(), async (tx) => {
      const stored = (await loadPolicyForChange(tx, policy.id))!;
      const tables = await getRatingTables(tx, stored.ratingVersionId);
      const change = { kind: "driver_added", driver: PARTNER } as const;
      const atZero = {
        ...stored,
        approvals: stored.approvals.map((a) => ({ ...a, loadingPercent: 0 })),
      };
      return [
        priceChange(stored, change, tables, TODAY),
        priceChange(atZero, change, tables, TODAY),
      ];
    });
    if (loaded!.outcome !== "quoted" || unloaded!.outcome !== "quoted") {
      throw new Error("expected both to quote");
    }
    for (const side of ["before", "after"] as const) {
      const want = Math.round(unloaded!.before.premiumPence * 1.2);
      if (side === "before")
        expect(Math.abs(loaded!.before.premiumPence - want)).toBeLessThanOrEqual(1);
      else {
        const wantAfter = Math.round(unloaded!.after.premiumPence * 1.2);
        expect(Math.abs(loaded!.after.premiumPence - wantAfter)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("a bigger figure than approved refers again", async () => {
    const { policy, key, decisionId } = await highGroupPolicy();
    await withTx(getDb(), async (tx) => {
      await insertApprovals(tx, policy.id, [carApproval(key, 45)], {
        decisionId,
        loadingPercent: 20,
        sourceChangeId: null,
        liveFrom: NOW,
      });
    });
    expect(await addPartner(policy.id)).toMatchObject({ outcome: "referred", side: "before" });
  });

  it("syncLoading takes the newest live approval and clears to null", async () => {
    const { policy, key, decisionId } = await highGroupPolicy();
    const [mainDriver] = await getDb()
      .select()
      .from(drivers)
      .where(eq(drivers.quoteItemId, policy.quoteItemId));
    await withTx(getDb(), async (tx) => {
      await insertApprovals(tx, policy.id, [carApproval(key)], {
        decisionId,
        loadingPercent: 20,
        sourceChangeId: null,
        liveFrom: NOW,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      });
      await insertApprovals(
        tx,
        policy.id,
        [
          {
            reasonCode: "driver_age",
            subject: "driver",
            subjectKey: mainDriver!.id,
            driverId: mainDriver!.id,
            approvedFigure: 81,
          },
        ],
        { decisionId, loadingPercent: 15, sourceChangeId: null, liveFrom: NOW },
      );
      expect(await syncLoading(tx, policy.id)).toBe(15);
    });
    const live = await liveApprovals(getDb(), policy.id);
    expect(live.map((a) => a.reasonCode)).toEqual(["high_insurance_group", "driver_age"]);

    // Clearing the driver's approval leaves the car's, and its loading
    const [, driverApproval] = live;
    const changeId = await refusedChange(policy);
    await withTx(getDb(), async (tx) => {
      await clearApprovals(tx, [driverApproval!.id], changeId, NOW);
      expect(await syncLoading(tx, policy.id)).toBe(20);
    });
    expect((await liveApprovals(getDb(), policy.id)).map((a) => a.reasonCode)).toEqual([
      "high_insurance_group",
    ]);
    await withTx(getDb(), async (tx) => {
      await clearApprovals(tx, [live[0]!.id], changeId, NOW);
      expect(await syncLoading(tx, policy.id)).toBeNull();
    });
  });

  it("a version written with a loading carries it on the snapshot", async () => {
    const { policy, key, decisionId } = await highGroupPolicy();
    const changeId = await refusedChange(policy);
    await withTx(getDb(), async (tx) => {
      await insertApprovals(tx, policy.id, [carApproval(key)], {
        decisionId,
        loadingPercent: 20,
        sourceChangeId: null,
        liveFrom: NOW,
      });
      await syncLoading(tx, policy.id);
      await writeVersion(tx, policy.id, 2, changeId, NOW);
    });
    const [latest] = await getDb()
      .select({ snapshot: policyVersions.snapshot })
      .from(policyVersions)
      .where(eq(policyVersions.policyId, policy.id))
      .orderBy(desc(policyVersions.version))
      .limit(1);
    expect(latest!.snapshot).toMatchObject({
      underwriting: {
        loadingPercent: 20,
        approvals: [{ reasonCode: "high_insurance_group", subject: "vehicle", approvedFigure: 47 }],
      },
    });
  });
});
