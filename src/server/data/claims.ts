import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";

import {
  ALL_CHIPS,
  claimablePolicy,
  fromIncidentAt,
  type ChipKey,
  type ClaimProduct,
  type IncidentType,
} from "#/features/claims/incident";
import { todayIso } from "#/features/quote/schemas/dates";
import { OPEN_CLAIM_STATUSES } from "#/server/account/constants";
import { audit } from "#/server/audit/audit";
import { assertNoConflict } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import type { Db } from "#/server/db/client";
import { claims, claimThirdParties, policies } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { claimStatuses } from "#/server/db/schema/values";

import { defineRead } from "./define";
import { claimDetailColumns, claimSummaryColumns, labelsFor, policyTitle } from "./summaries";

// Claim reads (4.5). The customer reads return only the signed-in customer's own claims and never
// staff notes (`internal` events); the staff reads further down show everything except the staff
// member's own claims.

export interface ClaimSummary {
  id: string;
  reference: string;
  policyId: string;
  status: string;
  incidentType: string;
  incidentAt: Date | null;
  submittedAt: Date | null;
  createdAt: Date;
}

export interface ClaimEventView {
  id: number;
  type: string;
  fromStatus: string | null;
  toStatus: string | null;
  note: string | null;
  createdAt: Date;
}

/** A claim's settlement as the customer sees it (6.6, decision 7) */
export interface SettlementView {
  approvedPence: number;
  excessPence: number;
  payoutPence: number;
  payeeName: string;
  accountLast4: string;
  status: "scheduled" | "paid";
  /** ISO day */
  expectedOn: string;
  paidAt: Date | null;
}

/** One message on a claim's thread (6.6, decision 8). Staff user ids never leave the server */
export interface MessageView {
  id: string;
  from: "customer" | "staff";
  /** A staff sender's display name; null for the customer, or a staff account that's gone */
  senderName: string | null;
  body: string;
  createdAt: Date;
  /** A staff message the customer hasn't seen */
  isNew: boolean;
}

export type CustomerClaimDetail = ClaimSummary & {
  incidentLocation: string | null;
  description: string | null;
  otherVehicleInvolved: boolean;
  rearEnded: boolean;
  injuries: boolean;
  someoneElseResponsible: boolean;
  homeUninhabitable: boolean;
  emergencyRepairsDone: boolean;
  policeAttended: boolean;
  policeReference: string | null;
  claimedAmountPence: number | null;
  version: number;
  events: ClaimEventView[];
};

export const listMyClaims = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<ClaimSummary[]> => {
    if (!actor.customerId) return [];
    return db.query.claims.findMany({
      columns: claimSummaryColumns,
      where: eq(claims.customerId, actor.customerId),
      orderBy: desc(claims.createdAt),
    });
  },
);

export const getMyClaim = defineRead(
  "signed_in",
  z.object({ claimId: z.uuid() }),
  async (actor, { claimId }, db): Promise<CustomerClaimDetail> => {
    if (!actor.customerId) throw new AuthzError("NOT_FOUND");
    const claim = await db.query.claims.findFirst({
      columns: claimDetailColumns,
      where: and(eq(claims.id, claimId), eq(claims.customerId, actor.customerId)),
      with: {
        events: {
          columns: {
            id: true,
            type: true,
            fromStatus: true,
            toStatus: true,
            note: true,
            createdAt: true,
          },
          where: (event, { eq }) => eq(event.visibility, "customer"),
          orderBy: (event, { asc }) => [asc(event.createdAt)],
        },
      },
    });
    if (!claim) throw new AuthzError("NOT_FOUND");
    return claim;
  },
);

// --- The Claims centre and the claim steps (6.4) ---

/** A policy a claim can be started on, as the steps and the Claims centre show it */
export interface ClaimPolicyOption {
  id: string;
  reference: string;
  product: ClaimProduct;
  /** The plate (or make and model), or the address's first line */
  title: string;
  /** Make and model, or the town */
  subtitle: string;
  startsOn: string;
  endsOn: string;
  /** Home's address, which step 2 offers as "Where did it happen?" */
  homeAddress: string | null;
  draftReference: string | null;
}

export interface DraftCard {
  reference: string;
  policyReference: string;
  product: ClaimProduct;
  incidentType: IncidentType;
  createdAt: Date;
  /** Step 2 has been saved at least once */
  hasDetails: boolean;
  /** Step 2's required fields are all saved, so "Continue your claim" opens Documents (6.5) */
  detailsComplete: boolean;
}

export interface ClaimRow {
  reference: string;
  product: ClaimProduct;
  incidentType: IncidentType;
  incidentAt: Date | null;
  status: string;
}

export interface ClaimsCentre {
  eligiblePolicies: ClaimPolicyOption[];
  drafts: DraftCard[];
  open: ClaimRow[];
  past: ClaimRow[];
}

export interface ThirdPartyView {
  name: string | null;
  registration: string | null;
  insurerName: string | null;
  policyNumber: string | null;
  phone: string | null;
}

export interface DraftView {
  /** The claim's id: the uploads' parent (6.5) */
  id: string;
  reference: string;
  version: number;
  /** When it was last saved, for "Your draft was saved at …" (6.5) */
  savedAt: Date;
  /** The policy's total excess, compulsory plus voluntary (6.5) */
  excessPence: number;
  policy: ClaimPolicyOption;
  incidentType: IncidentType;
  day: string | null;
  time: string | null;
  location: string | null;
  description: string | null;
  chips: Record<ChipKey, boolean>;
  policeAttended: boolean;
  policeReference: string | null;
  thirdParties: ThirdPartyView[];
}

type PolicyRow = Pick<
  typeof policies.$inferSelect,
  "id" | "reference" | "product" | "status" | "startsOn" | "endsOn" | "quoteItemId"
>;

async function optionsFor(
  db: Db,
  rows: PolicyRow[],
  draftByPolicy: Map<string, string>,
): Promise<ClaimPolicyOption[]> {
  const labels = await labelsFor(
    db,
    rows.map((r) => r.quoteItemId),
  );
  return rows.map((r) => {
    const product = r.product as ClaimProduct;
    return {
      id: r.id,
      reference: r.reference,
      product,
      ...policyTitle(labels.get(r.quoteItemId) ?? null, product),
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      draftReference: draftByPolicy.get(r.id) ?? null,
    };
  });
}

const policyColumns = {
  id: true,
  reference: true,
  product: true,
  status: true,
  startsOn: true,
  endsOn: true,
  quoteItemId: true,
} as const;

export const getMyClaimsCentre = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<ClaimsCentre> => {
    const empty = { eligiblePolicies: [], drafts: [], open: [], past: [] };
    if (!actor.customerId) return empty;
    const [policyRows, claimRows] = await Promise.all([
      db.query.policies.findMany({
        columns: policyColumns,
        where: eq(policies.customerId, actor.customerId),
        orderBy: asc(policies.createdAt),
      }),
      db.query.claims.findMany({
        columns: {
          reference: true,
          policyId: true,
          status: true,
          incidentType: true,
          incidentAt: true,
          incidentLocation: true,
          description: true,
          createdAt: true,
        },
        where: eq(claims.customerId, actor.customerId),
        orderBy: desc(claims.createdAt),
      }),
    ]);
    const today = todayIso(new Date());
    const productOf = new Map(policyRows.map((p) => [p.id, p.product as ClaimProduct]));
    const referenceOf = new Map(policyRows.map((p) => [p.id, p.reference]));
    const drafts = claimRows.filter((c) => c.status === "draft");
    const draftByPolicy = new Map(drafts.map((d) => [d.policyId, d.reference]));
    const row = (c: (typeof claimRows)[number]): ClaimRow => ({
      reference: c.reference,
      product: productOf.get(c.policyId)!,
      incidentType: c.incidentType as IncidentType,
      incidentAt: c.incidentAt,
      status: c.status,
    });
    return {
      eligiblePolicies: await optionsFor(
        db,
        policyRows.filter((p) => claimablePolicy(p, today)),
        draftByPolicy,
      ),
      drafts: drafts.map((d) => ({
        reference: d.reference,
        policyReference: referenceOf.get(d.policyId)!,
        product: productOf.get(d.policyId)!,
        incidentType: d.incidentType as IncidentType,
        createdAt: d.createdAt,
        hasDetails: d.incidentAt !== null || d.incidentLocation !== null || d.description !== null,
        detailsComplete: d.incidentAt !== null && !!d.incidentLocation && !!d.description,
      })),
      open: claimRows
        .filter((c) => (OPEN_CLAIM_STATUSES as readonly string[]).includes(c.status))
        .map(row),
      past: claimRows.filter((c) => c.status === "declined" || c.status === "settled").map(row),
    };
  },
);

export const getMyClaimDraft = defineRead(
  "signed_in",
  z.object({ reference: z.string().regex(/^KRB-C-[0-9]{5}$/) }),
  async (
    actor,
    { reference },
    db,
  ): Promise<{ status: "draft"; claim: DraftView } | { status: "submitted" }> => {
    if (!actor.customerId) throw new AuthzError("NOT_FOUND");
    const claim = await db.query.claims.findFirst({
      where: and(eq(claims.reference, reference), eq(claims.customerId, actor.customerId)),
    });
    if (!claim) throw new AuthzError("NOT_FOUND");
    if (claim.status !== "draft") return { status: "submitted" };
    const [policy, parties] = await Promise.all([
      db.query.policies.findFirst({
        columns: { ...policyColumns, compulsoryExcessPence: true, voluntaryExcessPence: true },
        where: and(eq(policies.id, claim.policyId), eq(policies.customerId, actor.customerId)),
      }),
      db
        .select({
          name: claimThirdParties.name,
          registration: claimThirdParties.registration,
          insurerName: claimThirdParties.insurerName,
          policyNumber: claimThirdParties.policyNumber,
          phone: claimThirdParties.phone,
        })
        .from(claimThirdParties)
        .where(inArray(claimThirdParties.claimId, [claim.id]))
        .orderBy(asc(claimThirdParties.createdAt), asc(claimThirdParties.id)),
    ]);
    const [option] = await optionsFor(db, [policy!], new Map([[claim.policyId, reference]]));
    const when = claim.incidentAt ? fromIncidentAt(claim.incidentAt) : null;
    return {
      status: "draft",
      claim: {
        id: claim.id,
        reference,
        version: claim.version,
        savedAt: claim.updatedAt,
        excessPence: policy!.compulsoryExcessPence + policy!.voluntaryExcessPence,
        policy: option!,
        incidentType: claim.incidentType as IncidentType,
        day: when?.day ?? null,
        time: when?.time ?? null,
        location: claim.incidentLocation,
        description: claim.description,
        chips: Object.fromEntries(ALL_CHIPS.map((chip) => [chip, claim[chip]])) as Record<
          ChipKey,
          boolean
        >,
        policeAttended: claim.policeAttended,
        policeReference: claim.policeReference,
        thirdParties: parties,
      },
    };
  },
);

export interface SubmittedView {
  reference: string;
  product: ClaimProduct;
  incidentType: IncidentType;
  policy: ClaimPolicyOption;
  excessPence: number;
  submittedAt: Date;
}

/** The Submitted page's claim (6.5): the customer's own sent claim; a draft says so */
export const getMySubmittedClaim = defineRead(
  "signed_in",
  z.object({ reference: z.string().regex(/^KRB-C-[0-9]{5}$/) }),
  async (
    actor,
    { reference },
    db,
  ): Promise<{ status: "submitted"; claim: SubmittedView } | { status: "draft" }> => {
    if (!actor.customerId) throw new AuthzError("NOT_FOUND");
    const claim = await db.query.claims.findFirst({
      columns: {
        policyId: true,
        status: true,
        incidentType: true,
        submittedAt: true,
        createdAt: true,
      },
      where: and(eq(claims.reference, reference), eq(claims.customerId, actor.customerId)),
    });
    if (!claim) throw new AuthzError("NOT_FOUND");
    if (claim.status === "draft") return { status: "draft" };
    const policy = await db.query.policies.findFirst({
      columns: { ...policyColumns, compulsoryExcessPence: true, voluntaryExcessPence: true },
      where: and(eq(policies.id, claim.policyId), eq(policies.customerId, actor.customerId)),
    });
    const [option] = await optionsFor(db, [policy!], new Map());
    return {
      status: "submitted",
      claim: {
        reference,
        product: option!.product,
        incidentType: claim.incidentType as IncidentType,
        policy: option!,
        excessPence: policy!.compulsoryExcessPence + policy!.voluntaryExcessPence,
        // The seed's older claims may predate submitted_at being set; created_at stands in
        submittedAt: claim.submittedAt ?? claim.createdAt,
      },
    };
  },
);

export type StaffClaimSummary = ClaimSummary & {
  customerId: string;
  assignedHandlerId: string | null;
};

export type StaffClaimDetail = Omit<CustomerClaimDetail, "events"> & {
  customerId: string;
  assignedHandlerId: string | null;
  events: (ClaimEventView & { visibility: string; actorUserId: string | null })[];
};

const page = {
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
};

export const staffListClaims = defineRead(
  "claims.read_all",
  z.object({ status: z.enum(claimStatuses).optional(), ...page }),
  async (actor, { status, limit, offset }, db): Promise<StaffClaimSummary[]> => {
    return db.query.claims.findMany({
      columns: { ...claimSummaryColumns, customerId: true, assignedHandlerId: true },
      where: and(
        status ? eq(claims.status, status) : undefined,
        // A staff member who is also a customer never sees their own claims in the queue. With no
        // customer row there is nothing to exclude (never `ne(col, null)`, which matches nothing).
        actor.customerId === null ? undefined : ne(claims.customerId, actor.customerId),
      ),
      orderBy: [desc(claims.createdAt), desc(claims.id)],
      limit,
      offset,
    });
  },
);

export const staffGetClaim = defineRead(
  "claims.read_all",
  z.object({ claimId: z.uuid() }),
  async (actor, { claimId }, db): Promise<StaffClaimDetail> => {
    // One transaction, so the view is recorded only if the read succeeds and a refused read writes
    // nothing (4.5b)
    return withTx(db, async (tx) => {
      const claim = await tx.query.claims.findFirst({
        columns: { ...claimDetailColumns, customerId: true, assignedHandlerId: true },
        where: eq(claims.id, claimId),
        with: {
          events: {
            columns: {
              id: true,
              type: true,
              fromStatus: true,
              toStatus: true,
              note: true,
              createdAt: true,
              visibility: true,
              actorUserId: true,
            },
            orderBy: (event, { asc }) => [asc(event.createdAt), asc(event.id)],
          },
        },
      });
      if (!claim) throw new AuthzError("NOT_FOUND");
      assertNoConflict(actor, claim.customerId);
      await audit(tx, { actor, action: "claim.viewed", entityId: claimId });
      return claim;
    });
  },
);
