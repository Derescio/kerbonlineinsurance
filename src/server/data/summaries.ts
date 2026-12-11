import { inArray } from "drizzle-orm";

import type { Db } from "#/server/db/client";
import type { Tx } from "#/server/db/tx";
import { properties, vehicles } from "#/server/db/schema";

import type { ClaimProduct } from "#/features/claims/incident";

import type { PolicyLabel } from "./policies";

// Column picks shared by the customer reads. Not a read, so it stays out of index.ts.
export const claimSummaryColumns = {
  id: true,
  reference: true,
  policyId: true,
  status: true,
  incidentType: true,
  incidentAt: true,
  submittedAt: true,
  createdAt: true,
} as const;

// The extra columns on a claim's detail, shared by the customer and staff reads.
export const claimDetailColumns = {
  ...claimSummaryColumns,
  incidentLocation: true,
  description: true,
  otherVehicleInvolved: true,
  rearEnded: true,
  injuries: true,
  someoneElseResponsible: true,
  homeUninhabitable: true,
  emergencyRepairsDone: true,
  policeAttended: true,
  policeReference: true,
  claimedAmountPence: true,
  version: true,
} as const;

/**
 * Each quote item's car or home, read from its detail row (6.1, decision 5; shared with 6.4's
 * claim steps). The ids come from the actor's policies. Not a read, so the suite's scan skips it
 */
export async function labelsFor(
  db: Db | Tx,
  quoteItemIds: string[],
): Promise<Map<string, PolicyLabel>> {
  const labels = new Map<string, PolicyLabel>();
  if (quoteItemIds.length === 0) return labels;
  const [cars, homes] = await Promise.all([
    db
      .select({
        quoteItemId: vehicles.quoteItemId,
        plate: vehicles.registration,
        make: vehicles.make,
        model: vehicles.model,
      })
      .from(vehicles)
      .where(inArray(vehicles.quoteItemId, quoteItemIds)),
    db
      .select({
        quoteItemId: properties.quoteItemId,
        line1: properties.addressLine1,
        town: properties.town,
      })
      .from(properties)
      .where(inArray(properties.quoteItemId, quoteItemIds)),
  ]);
  for (const { quoteItemId, ...car } of cars) labels.set(quoteItemId, { kind: "car", ...car });
  for (const { quoteItemId, ...home } of homes) labels.set(quoteItemId, { kind: "home", ...home });
  return labels;
}

/** A policy's title and subtitle on the claim pages: the plate and car, or the address (6.4) */
export function policyTitle(label: PolicyLabel, product: ClaimProduct) {
  if (label?.kind === "car") {
    const car = `${label.make} ${label.model}`;
    return { title: label.plate ?? car, subtitle: car, homeAddress: null };
  }
  if (label?.kind === "home") {
    return {
      title: label.line1,
      subtitle: label.town,
      homeAddress: `${label.line1}, ${label.town}`,
    };
  }
  return { title: product === "car" ? "Your car" : "Your home", subtitle: "", homeAddress: null };
}

/** The policy as one line, "KR24 BXL · Volkswagen Golf" or "12 Elm Road · Reading" (6.5's email) */
export async function claimPolicyLine(
  db: Db | Tx,
  policy: { quoteItemId: string; product: string },
): Promise<string> {
  const labels = await labelsFor(db, [policy.quoteItemId]);
  const { title, subtitle } = policyTitle(
    labels.get(policy.quoteItemId) ?? null,
    policy.product as ClaimProduct,
  );
  return subtitle && subtitle !== title ? `${title} · ${subtitle}` : title;
}
