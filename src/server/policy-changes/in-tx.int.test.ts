import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { policies, policyChanges } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import {
  boughtCarPolicy,
  presetSubscription,
  resetPolicyWorld,
  setUpPolicyWorld,
} from "#/test/bought-policy";
import { fakeStripe } from "#/test/stripe-fake";

import { confirmChangeIn, priceChangeIn } from "./writes";

// The engine's bodies inside a caller's transaction (7.5, decision 5): Kerbie's propose and confirm
// open the transaction, so whatever the caller does after the body rolls the body back too.

const CHANGE_AT = new Date("2026-12-01T10:00:00Z");
const TODAY = "2026-12-01";
const stripe = fakeStripe();

const ARJUN = {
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

class Rollback extends Error {}

beforeAll(() => setUpPolicyWorld());
beforeEach(resetPolicyWorld);
afterAll(closeDb);

async function changeRows(policyId: string) {
  return getDb().select().from(policyChanges).where(eq(policyChanges.policyId, policyId));
}

describe("the engine's bodies in the caller's transaction", () => {
  it("leaves no priced row when the caller's transaction rolls back", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    await expect(
      withTx(getDb(), async (tx) => {
        const result = await priceChangeIn(
          tx,
          actor,
          { reference: policy.reference, change: { kind: "driver_added", driver: ARJUN } as never },
          TODAY,
        );
        expect(result.status).toBe("priced");
        throw new Rollback();
      }),
    ).rejects.toThrow(Rollback);
    expect(await changeRows(policy.id)).toEqual([]);
  });

  it("leaves the policy and the priced change as they were when the caller throws after confirm", async () => {
    const { actor, policy } = await boughtCarPolicy({ plan: "monthly" });
    await presetSubscription(stripe, policy.quoteId);
    const priced = await withTx(getDb(), (tx) =>
      priceChangeIn(
        tx,
        actor,
        { reference: policy.reference, change: { kind: "driver_added", driver: ARJUN } as never },
        TODAY,
      ),
    );
    if (priced.status !== "priced") throw new Error(`not priced: ${priced.status}`);

    await expect(
      withTx(getDb(), async (tx) => {
        const { result } = await confirmChangeIn(tx, actor, priced.changeId, {
          now: CHANGE_AT,
          stripe,
        });
        expect(result.status).toBe("applied");
        throw new Rollback();
      }),
    ).rejects.toThrow(Rollback);

    const [row] = await getDb().select().from(policies).where(eq(policies.id, policy.id));
    expect(row!.version).toBe(1);
    const [change] = await changeRows(policy.id);
    expect(change!.status).toBe("priced");
  });
});
