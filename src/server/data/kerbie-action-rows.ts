import { and, asc, eq, gte } from "drizzle-orm";

import { drivers, kerbieActions, policies, policyChanges } from "#/server/db/schema";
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

/** An action's change: its status (applied, waiting for payment or dropped) and what was asked */
export async function changeOf(
  tx: Tx,
  changeId: string,
): Promise<{ status: string; request: unknown } | null> {
  const [row] = await tx
    .select({ status: policyChanges.status, request: policyChanges.request })
    .from(policyChanges)
    .where(eq(policyChanges.id, changeId));
  return row ?? null;
}

/** A policy's number and how it's paid, for the card's outcome lines */
export async function policyForOutcome(
  tx: Tx,
  policyId: string,
): Promise<{ reference: string; quoteId: string } | null> {
  const [row] = await tx
    .select({ reference: policies.reference, quoteId: policies.quoteId })
    .from(policies)
    .where(eq(policies.id, policyId));
  return row ?? null;
}

/** A driver's name, read before a removal takes their row away */
export async function driverNameOf(tx: Tx, driverId: string): Promise<string | null> {
  const [row] = await tx
    .select({ firstName: drivers.firstName, lastName: drivers.lastName })
    .from(drivers)
    .where(eq(drivers.id, driverId));
  return row ? `${row.firstName} ${row.lastName}` : null;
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

/** The customer's car policies that haven't ended, earliest start first (decision 2) */
export async function myActiveCarPolicies(
  tx: Tx,
  customerId: string,
  today: string,
): Promise<(MyPolicyRef & { startsOn: string })[]> {
  return tx
    .select({
      id: policies.id,
      reference: policies.reference,
      product: policies.product,
      startsOn: policies.startsOn,
    })
    .from(policies)
    .where(
      and(
        eq(policies.customerId, customerId),
        eq(policies.product, "car"),
        eq(policies.status, "active"),
        gte(policies.endsOn, today),
      ),
    )
    .orderBy(asc(policies.startsOn));
}
