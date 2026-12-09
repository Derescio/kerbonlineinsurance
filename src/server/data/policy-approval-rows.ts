import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Hit } from "#/features/rating/eligibility";
import { policies, policyApprovals } from "#/server/db/schema";
import type { ApprovalSubject, ReasonCode } from "#/server/db/schema/values";
import type { Db } from "#/server/db/client";
import type { Tx } from "#/server/db/tx";

// What an underwriter accepted on a policy (6.11b, decision 14): one referral rule on one subject,
// up to a figure. Pending while the change it came with waits, live once it applies, cleared when a
// change removes its subject. policies.loading_percent follows the newest live approval.

export interface PolicyApproval {
  id: string;
  reasonCode: ReasonCode;
  subject: ApprovalSubject;
  subjectKey: string;
  driverId: string | null;
  approvedFigure: number | null;
  loadingPercent: number;
  underwritingDecisionId: number;
  createdAt: Date;
}

export type NewApproval = Pick<
  PolicyApproval,
  "reasonCode" | "subject" | "subjectKey" | "driverId" | "approvedFigure"
>;

/** The subjects a policy has, by key: what an approval's subject must still be to apply */
export interface ApprovalSubjects {
  /** The car's registration, or its catalogue variant when it has none */
  vehicleKey?: string;
  /** Main driver first, then named drivers in rating order; "new" for a driver being added */
  driverIds?: string[];
  propertyId?: string;
  businessId?: string;
  /** The policy's own quote item: the whole risk (past claims, the premium maximum) */
  policyKey: string;
}

/** Rules about the whole risk rather than one thing on it */
const POLICY_RULES: readonly ReasonCode[] = ["past_claims", "premium_above_max"];

/** The key a car is approved under (6.11b, decision 14) */
export function vehicleKey(vehicle: {
  registration: string | null;
  catalogueVariantId: string | null;
}): string {
  return vehicle.registration ?? vehicle.catalogueVariantId ?? "unregistered";
}

/** Whether the approval's subject is still on the policy */
export function stillApplies(approval: NewApproval, subjects: ApprovalSubjects): boolean {
  switch (approval.subject) {
    case "vehicle":
      return approval.subjectKey === subjects.vehicleKey;
    case "driver":
      return (subjects.driverIds ?? []).includes(driverKey(approval));
    case "property":
      return approval.subjectKey === subjects.propertyId;
    case "business":
      return approval.subjectKey === subjects.businessId;
    case "policy":
      return approval.subjectKey === subjects.policyKey;
  }
}

/** A driver approval's driver: its row, or "new" for the driver its change adds */
const driverKey = (approval: NewApproval): string => approval.driverId ?? approval.subjectKey;

/** The approval as priceQuote() matches it: a driver row becomes its rating position */
export function acceptedHit(
  approval: NewApproval,
  subjects: ApprovalSubjects,
): { reason: ReasonCode; driver: "main" | number | null; maxFigure: number | null } | null {
  if (!stillApplies(approval, subjects)) return null;
  let driver: "main" | number | null = null;
  if (approval.subject === "driver") {
    const index = (subjects.driverIds ?? []).indexOf(driverKey(approval));
    driver = index === 0 ? "main" : index;
  }
  return { reason: approval.reasonCode, driver, maxFigure: approval.approvedFigure };
}

/**
 * The approvals for an underwriter's decision: every referral hit, on its subject. A driver being
 * added has no row yet: its approval is keyed "new" until the change applies. The premium maximum
 * is approved up to the premium the handler saw (its hit's figure).
 */
export function approvalsFromHits(hits: Hit[], subjects: ApprovalSubjects): NewApproval[] {
  const out: NewApproval[] = [];
  for (const hit of hits) {
    if (hit.outcome !== "referred") continue;
    if (hit.driver !== null) {
      const driverId = (subjects.driverIds ?? [])[hit.driver === "main" ? 0 : hit.driver];
      if (!driverId) throw new Error(`approvalsFromHits: no driver at ${hit.driver}`);
      out.push({
        reasonCode: hit.reason,
        subject: "driver",
        subjectKey: driverId,
        driverId: driverId === "new" ? null : driverId,
        // A driver accepted for their age stays accepted as they age: a birthday isn't a risk
        // the handler didn't see (found building the renewal: every year would refer again)
        approvedFigure: hit.reason === "driver_age" ? null : hit.figure,
      });
    } else if (POLICY_RULES.includes(hit.reason)) {
      out.push(subjectApproval(hit, "policy", subjects.policyKey));
    } else if (subjects.vehicleKey !== undefined) {
      out.push(subjectApproval(hit, "vehicle", subjects.vehicleKey));
    } else if (subjects.propertyId !== undefined) {
      out.push(subjectApproval(hit, "property", subjects.propertyId));
    } else if (subjects.businessId !== undefined) {
      out.push(subjectApproval(hit, "business", subjects.businessId));
    }
  }
  return out;
}

const subjectApproval = (hit: Hit, subject: ApprovalSubject, key: string): NewApproval => ({
  reasonCode: hit.reason,
  subject,
  subjectKey: key,
  driverId: null,
  approvedFigure: hit.figure,
});

/** The newest approval's loading among these, or null when there are none */
export function loadingOf(
  approvals: { id?: string; loadingPercent: number; createdAt: Date }[],
): number | null {
  // Newest first, ties by the higher id, as syncLoading orders them
  const newest = [...approvals].sort(
    (a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime() || (b.id ?? "").localeCompare(a.id ?? ""),
  )[0];
  return newest?.loadingPercent ?? null;
}

const columns = {
  id: policyApprovals.id,
  reasonCode: policyApprovals.reasonCode,
  subject: policyApprovals.subject,
  subjectKey: policyApprovals.subjectKey,
  driverId: policyApprovals.driverId,
  approvedFigure: policyApprovals.approvedFigure,
  loadingPercent: policyApprovals.loadingPercent,
  underwritingDecisionId: policyApprovals.underwritingDecisionId,
  createdAt: policyApprovals.createdAt,
};

/** The policy's live approvals, oldest first */
export async function liveApprovals(db: Db | Tx, policyId: string): Promise<PolicyApproval[]> {
  const rows = await db
    .select(columns)
    .from(policyApprovals)
    .where(
      and(
        eq(policyApprovals.policyId, policyId),
        isNotNull(policyApprovals.liveFrom),
        isNull(policyApprovals.clearedAt),
      ),
    )
    .orderBy(asc(policyApprovals.createdAt), asc(policyApprovals.id));
  return rows as PolicyApproval[];
}

/** The approvals a handler's decision on a change made, waiting for it to apply */
export async function pendingApprovals(
  db: Db | Tx,
  sourceChangeId: string,
): Promise<PolicyApproval[]> {
  const rows = await db
    .select(columns)
    .from(policyApprovals)
    .where(
      and(eq(policyApprovals.sourceChangeId, sourceChangeId), isNull(policyApprovals.liveFrom)),
    )
    .orderBy(asc(policyApprovals.createdAt), asc(policyApprovals.id));
  return rows as PolicyApproval[];
}

export async function insertApprovals(
  tx: Tx,
  policyId: string,
  rows: NewApproval[],
  opts: {
    decisionId: number;
    loadingPercent: number;
    sourceChangeId: string | null;
    /** Live at once (a bought or renewed policy); otherwise pending until the change applies */
    liveFrom: Date | null;
    /** For a renewal's copies: keep the original order */
    createdAt?: Date;
  },
): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(policyApprovals).values(
    rows.map((r) => ({
      policyId,
      ...r,
      loadingPercent: opts.loadingPercent,
      underwritingDecisionId: opts.decisionId,
      sourceChangeId: opts.sourceChangeId,
      liveFrom: opts.liveFrom,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    })),
  );
}

/** The change's pending approvals go live as it applies */
export async function makeLive(tx: Tx, sourceChangeId: string, now: Date): Promise<void> {
  await tx
    .update(policyApprovals)
    .set({ liveFrom: now })
    .where(
      and(
        eq(policyApprovals.sourceChangeId, sourceChangeId),
        isNull(policyApprovals.liveFrom),
        // A driver's "new" placeholder was cleared for its copy on the driver's row
        isNull(policyApprovals.clearedAt),
      ),
    );
}

/** Clears these live approvals: a change removed their subject */
export async function clearApprovals(
  tx: Tx,
  ids: string[],
  changeId: string,
  now: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(policyApprovals)
    .set({ clearedAt: now, clearedByChangeId: changeId })
    .where(and(inArray(policyApprovals.id, ids), isNull(policyApprovals.clearedAt)));
}

/** Sets policies.loading_percent from the newest live approval, null when none is live */
export async function syncLoading(tx: Tx, policyId: string): Promise<number | null> {
  const [newest] = await tx
    .select({ loadingPercent: policyApprovals.loadingPercent })
    .from(policyApprovals)
    .where(
      and(
        eq(policyApprovals.policyId, policyId),
        isNotNull(policyApprovals.liveFrom),
        isNull(policyApprovals.clearedAt),
      ),
    )
    .orderBy(desc(policyApprovals.createdAt), desc(policyApprovals.id))
    .limit(1);
  const loading = newest?.loadingPercent ?? null;
  await tx.update(policies).set({ loadingPercent: loading }).where(eq(policies.id, policyId));
  return loading;
}
