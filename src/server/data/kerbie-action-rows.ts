import { and, desc, eq, gte, lte } from "drizzle-orm";

import { kerbieActions, policies, policyChanges } from "#/server/db/schema";
import type { Tx } from "#/server/db/tx";

// Kerbie's proposal rows (7.5, decision 13), inside the propose and decide transactions. Nothing
// here checks who is asking: the callers pass the session's customer id.

export type KerbieActionRow = typeof kerbieActions.$inferSelect;
export type NewKerbieAction = typeof kerbieActions.$inferInsert;

export async function insertKerbieAction(tx: Tx, values: NewKerbieAction): Promise<string> {
  const [row] = await tx.insert(kerbieActions).values(values).returning({ id: kerbieActions.id });
  return row!.id;
}

/** The customer's action, locked until the transaction ends; null when it isn't theirs */
export async function lockMyKerbieAction(
  tx: Tx,
  actionId: string,
  customerId: string,
): Promise<KerbieActionRow | null> {
  const [row] = await tx
    .select()
    .from(kerbieActions)
    .where(and(eq(kerbieActions.id, actionId), eq(kerbieActions.customerId, customerId)))
    .for("update");
  return row ?? null;
}

export async function updateKerbieAction(
  tx: Tx,
  actionId: string,
  values: Partial<Pick<NewKerbieAction, "status" | "failureReason" | "changeId" | "decidedAt">>,
): Promise<void> {
  await tx.update(kerbieActions).set(values).where(eq(kerbieActions.id, actionId));
}

/** A confirmed action's change status: whether it was applied, waits for payment or was dropped */
export async function changeStatusOf(tx: Tx, changeId: string): Promise<string | null> {
  const [row] = await tx
    .select({ status: policyChanges.status })
    .from(policyChanges)
    .where(eq(policyChanges.id, changeId));
  return row?.status ?? null;
}

export interface MyPolicyRef {
  id: string;
  reference: string;
  product: string;
}

/** The customer's policy by its number; null when it isn't theirs */
export async function myPolicyByReference(
  tx: Tx,
  reference: string,
  customerId: string,
): Promise<MyPolicyRef | null> {
  const [row] = await tx
    .select({ id: policies.id, reference: policies.reference, product: policies.product })
    .from(policies)
    .where(and(eq(policies.reference, reference), eq(policies.customerId, customerId)));
  return row ?? null;
}

/** The customer's car policies in force today, newest first (decision 2): a renewal not yet started isn't */
export async function myActiveCarPolicies(
  tx: Tx,
  customerId: string,
  today: string,
): Promise<MyPolicyRef[]> {
  return tx
    .select({ id: policies.id, reference: policies.reference, product: policies.product })
    .from(policies)
    .where(
      and(
        eq(policies.customerId, customerId),
        eq(policies.product, "car"),
        eq(policies.status, "active"),
        lte(policies.startsOn, today),
        gte(policies.endsOn, today),
      ),
    )
    .orderBy(desc(policies.startsOn));
}
