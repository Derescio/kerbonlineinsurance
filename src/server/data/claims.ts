import { and, asc, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";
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
import { AuthzError } from "#/server/auth/errors";
import type { Db } from "#/server/db/client";
import type { SubmittedStatus } from "#/features/claims/status-labels";
import {
  claimEvents,
  claimMessages,
  claims,
  claimSettlements,
  claimThirdParties,
  files,
  policies,
  staffMembers,
} from "#/server/db/schema";

import { defineRead } from "./define";
import { listMyClaimFiles, type MyClaimFile } from "./files";
import { claimDetailColumns, claimSummaryColumns, labelsFor, policyTitle } from "./summaries";

// Claim reads (4.5). The customer reads return only the signed-in customer's own claims and never
// staff notes (`internal` events). The staff reads are in claims-staff.ts (6.10).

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
  /** "KR24 BXL · Volkswagen Golf" (6.6, decision 18) */
  policyLine: string;
  /** The newest change the customer can see (decision 2's rule) */
  updatedAt: Date;
  /** A staff message the customer hasn't seen */
  hasNewMessage: boolean;
}

export interface ClaimsCentre {
  eligiblePolicies: ClaimPolicyOption[];
  /**
   * With nothing to claim on: the day the customer's next policy starts, if one is bought but not
   * started, so the centre doesn't call it ended (fix after 6.4)
   */
  nextStartsOn: string | null;
  /** Whether the customer has any policy at all, so the centre can offer a quote instead */
  hasPolicies: boolean;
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
    const empty = {
      eligiblePolicies: [],
      nextStartsOn: null,
      hasPolicies: false,
      drafts: [],
      open: [],
      past: [],
    };
    if (!actor.customerId) return empty;
    const [policyRows, claimRows] = await Promise.all([
      db.query.policies.findMany({
        columns: policyColumns,
        where: eq(policies.customerId, actor.customerId),
        orderBy: asc(policies.createdAt),
      }),
      db.query.claims.findMany({
        columns: {
          id: true,
          reference: true,
          policyId: true,
          status: true,
          incidentType: true,
          incidentAt: true,
          incidentLocation: true,
          description: true,
          createdAt: true,
          updatedAt: true,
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
    const sent = claimRows.filter((c) => c.status !== "draft");
    const [labels, changes] = await Promise.all([
      labelsFor(
        db,
        policyRows.map((p) => p.quoteItemId),
      ),
      changesFor(
        db,
        sent.map((c) => c.id),
      ),
    ]);
    const lineOf = new Map(
      policyRows.map((p) => [
        p.id,
        oneLine(policyTitle(labels.get(p.quoteItemId) ?? null, p.product as ClaimProduct)),
      ]),
    );
    const row = (c: (typeof claimRows)[number]): ClaimRow => ({
      reference: c.reference,
      product: productOf.get(c.policyId)!,
      incidentType: c.incidentType as IncidentType,
      incidentAt: c.incidentAt,
      status: c.status,
      policyLine: lineOf.get(c.policyId) ?? "",
      updatedAt: newest(c.updatedAt, changes.latest.get(c.id)),
      hasNewMessage: (changes.unread.get(c.id) ?? 0) > 0,
    });
    return {
      eligiblePolicies: await optionsFor(
        db,
        policyRows.filter((p) => claimablePolicy(p, today)),
        draftByPolicy,
      ),
      nextStartsOn:
        policyRows
          .filter((p) => p.status === "active" && p.startsOn > today)
          .map((p) => p.startsOn)
          .sort()[0] ?? null,
      hasPolicies: policyRows.length > 0,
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

// --- The claim page (6.6) ---

/** The policy's title and subtitle as one line, as 6.5's email has it */
function oneLine({ title, subtitle }: { title: string; subtitle: string }) {
  return subtitle && subtitle !== title ? `${title} · ${subtitle}` : title;
}

function newest(first: Date, ...rest: (Date | null | undefined)[]): Date {
  return rest.reduce<Date>((a, b) => (b && b > a ? b : a), first);
}

/** Staff messages the customer hasn't seen, per claim (6.6, decision 2; Kerbie reuses it, 7.4) */
const unreadStaffMessages = () =>
  sql<number>`count(*) filter (where ${claimMessages.senderKind} = 'staff' and ${claimMessages.readAt} is null)::int`;

/**
 * Per sent claim: the newest change the customer can see beyond the claim row itself (a
 * customer-visible event, a message, a ready file), and its unread staff messages (decision 2)
 */
async function changesFor(db: Db, claimIds: string[]) {
  const latest = new Map<string, Date>();
  const unread = new Map<string, number>();
  if (claimIds.length === 0) return { latest, unread };
  const bump = (id: string, at: Date | null) => {
    if (at && (!latest.has(id) || at > latest.get(id)!)) latest.set(id, at);
  };
  const [events, messages, ready] = await Promise.all([
    db
      .select({ claimId: claimEvents.claimId, at: max(claimEvents.createdAt) })
      .from(claimEvents)
      .where(and(inArray(claimEvents.claimId, claimIds), eq(claimEvents.visibility, "customer")))
      .groupBy(claimEvents.claimId),
    db
      .select({
        claimId: claimMessages.claimId,
        at: max(claimMessages.createdAt),
        unread: unreadStaffMessages(),
      })
      .from(claimMessages)
      .where(inArray(claimMessages.claimId, claimIds))
      .groupBy(claimMessages.claimId),
    db
      .select({
        claimId: files.claimId,
        at: sql<Date>`max(coalesce(${files.confirmedAt}, ${files.createdAt}))`.mapWith(
          files.createdAt,
        ),
      })
      .from(files)
      .where(and(inArray(files.claimId, claimIds), eq(files.status, "ready")))
      .groupBy(files.claimId),
  ]);
  for (const e of events) bump(e.claimId, e.at);
  for (const f of ready) bump(f.claimId!, f.at);
  for (const m of messages) {
    bump(m.claimId, m.at);
    unread.set(m.claimId, m.unread);
  }
  return { latest, unread };
}

/** What the customer declared, for "Your claim details" (decision 12) */
export interface ClaimDetailsView {
  incidentType: IncidentType;
  incidentAt: Date | null;
  location: string | null;
  description: string | null;
  chips: Record<ChipKey, boolean>;
  policeAttended: boolean;
  policeReference: string | null;
  thirdParties: ThirdPartyView[];
}

export interface ClaimPageView {
  id: string;
  reference: string;
  status: SubmittedStatus;
  product: ClaimProduct;
  policyLine: string;
  /** The policy's total excess, compulsory plus voluntary */
  excessPence: number;
  submittedAt: Date;
  lastUpdatedAt: Date;
  /** When this read began, by the server's clock: what "seen" reaches up to (decision 10) */
  readAt: Date;
  /** The assigned handler's display name; never their user id */
  handlerName: string | null;
  details: ClaimDetailsView;
  /** Customer-visible events only, oldest first */
  events: ClaimEventView[];
  settlement: SettlementView | null;
  /** Oldest first */
  messages: MessageView[];
  /** Ready files only: a sent claim's pending and refused rows can't be removed, so aren't shown */
  files: MyClaimFile[];
}

/** A sent claim's page (6.6, decision 2): the customer's own only; a draft says so, for its redirect */
export const getMyClaimPage = defineRead(
  "signed_in",
  z.object({ reference: z.string().regex(/^KRB-C-[0-9]{5}$/) }),
  async (
    actor,
    { reference },
    db,
  ): Promise<{ status: "submitted"; claim: ClaimPageView } | { status: "draft" }> => {
    if (!actor.customerId) throw new AuthzError("NOT_FOUND");
    // Before any read: everything up to here is in what the page will show
    const readAt = new Date();
    const claim = await db.query.claims.findFirst({
      where: and(eq(claims.reference, reference), eq(claims.customerId, actor.customerId)),
    });
    if (!claim) throw new AuthzError("NOT_FOUND");
    if (claim.status === "draft") return { status: "draft" };

    const [policy, parties, events, settlement, messages, handler, claimFiles] = await Promise.all([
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
        .where(eq(claimThirdParties.claimId, claim.id))
        .orderBy(asc(claimThirdParties.createdAt), asc(claimThirdParties.id)),
      db
        .select({
          id: claimEvents.id,
          type: claimEvents.type,
          fromStatus: claimEvents.fromStatus,
          toStatus: claimEvents.toStatus,
          note: claimEvents.note,
          createdAt: claimEvents.createdAt,
        })
        .from(claimEvents)
        .where(and(eq(claimEvents.claimId, claim.id), eq(claimEvents.visibility, "customer")))
        .orderBy(asc(claimEvents.createdAt), asc(claimEvents.id)),
      db.query.claimSettlements.findFirst({ where: eq(claimSettlements.claimId, claim.id) }),
      db
        .select({
          id: claimMessages.id,
          senderKind: claimMessages.senderKind,
          body: claimMessages.body,
          createdAt: claimMessages.createdAt,
          readAt: claimMessages.readAt,
          staffName: staffMembers.displayName,
        })
        .from(claimMessages)
        .leftJoin(staffMembers, eq(staffMembers.userId, claimMessages.senderUserId))
        .where(eq(claimMessages.claimId, claim.id))
        .orderBy(asc(claimMessages.createdAt), asc(claimMessages.id)),
      claim.assignedHandlerId
        ? db.query.staffMembers.findFirst({
            columns: { displayName: true },
            where: eq(staffMembers.userId, claim.assignedHandlerId),
          })
        : null,
      listMyClaimFiles(actor, { claimId: claim.id }),
    ]);

    const [option] = await optionsFor(db, [policy!], new Map());
    const ready = claimFiles.filter((f) => f.status === "ready");
    const messageViews: MessageView[] = messages.map((m) => {
      const staff = m.senderKind === "staff";
      return {
        id: m.id,
        from: staff ? "staff" : "customer",
        senderName: staff ? m.staffName : null,
        body: m.body,
        createdAt: m.createdAt,
        isNew: staff && m.readAt === null,
      };
    });

    return {
      status: "submitted",
      claim: {
        id: claim.id,
        reference,
        status: claim.status as SubmittedStatus,
        product: option!.product,
        policyLine: oneLine(option!),
        excessPence: policy!.compulsoryExcessPence + policy!.voluntaryExcessPence,
        submittedAt: claim.submittedAt ?? claim.createdAt,
        lastUpdatedAt: newest(
          claim.updatedAt,
          events.at(-1)?.createdAt,
          messages.at(-1)?.createdAt,
          ...ready.map((f) => f.confirmedAt ?? f.createdAt),
        ),
        readAt,
        handlerName: handler?.displayName ?? null,
        details: {
          incidentType: claim.incidentType as IncidentType,
          incidentAt: claim.incidentAt,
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
        events,
        settlement: settlement
          ? {
              approvedPence: settlement.approvedAmountPence,
              excessPence: settlement.excessPence,
              payoutPence: settlement.payoutPence,
              payeeName: settlement.payeeName,
              accountLast4: settlement.accountLast4,
              status: settlement.status as SettlementView["status"],
              expectedOn: settlement.expectedOn,
              paidAt: settlement.paidAt,
            }
          : null,
        messages: messageViews,
        files: ready,
      },
    };
  },
);

export interface OpenClaimsSummary {
  count: number;
  newest: { reference: string; status: SubmittedStatus } | null;
  /** Unread staff messages across the open claims */
  newMessages: number;
}

/** The Overview's Open claims card (6.6, decision 17) */
export const getMyOpenClaimsSummary = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<OpenClaimsSummary> => {
    if (!actor.customerId) return { count: 0, newest: null, newMessages: 0 };
    const open = await db
      .select({ id: claims.id, reference: claims.reference, status: claims.status })
      .from(claims)
      .where(
        and(
          eq(claims.customerId, actor.customerId),
          inArray(claims.status, [...OPEN_CLAIM_STATUSES]),
        ),
      )
      .orderBy(desc(claims.createdAt), desc(claims.id));
    if (open.length === 0) return { count: 0, newest: null, newMessages: 0 };
    const [unread] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(claimMessages)
      .where(
        and(
          inArray(
            claimMessages.claimId,
            open.map((c) => c.id),
          ),
          eq(claimMessages.senderKind, "staff"),
          isNull(claimMessages.readAt),
        ),
      );
    return {
      count: open.length,
      newest: { reference: open[0]!.reference, status: open[0]!.status as SubmittedStatus },
      newMessages: unread?.n ?? 0,
    };
  },
);

// --- Kerbie (7.4) ---

/**
 * A sent claim as Kerbie reads it (7.4, decisions 4, 25 and 26): the settlement's state and dates,
 * never its amounts or bank details; a count of unread staff messages, never a body.
 */
export interface KerbieClaimSource {
  reference: string;
  policyReference: string;
  incidentType: string;
  status: string;
  incidentAt: Date | null;
  submittedAt: Date | null;
  settlement: { status: "scheduled" | "paid"; expectedOn: string; paidAt: Date | null } | null;
  unread: number;
}

/** The customer's 5 newest sent claims, for Kerbie's getMyClaims. Read-only: nothing is marked read */
export const listMyClaimsForKerbie = defineRead(
  "signed_in",
  z.object({}),
  async (actor, _input, db): Promise<KerbieClaimSource[]> => {
    if (!actor.customerId) return [];
    const rows = await db
      .select({
        id: claims.id,
        reference: claims.reference,
        policyReference: policies.reference,
        incidentType: claims.incidentType,
        status: claims.status,
        incidentAt: claims.incidentAt,
        submittedAt: claims.submittedAt,
        settlementStatus: claimSettlements.status,
        expectedOn: claimSettlements.expectedOn,
        paidAt: claimSettlements.paidAt,
      })
      .from(claims)
      .innerJoin(policies, eq(policies.id, claims.policyId))
      .leftJoin(claimSettlements, eq(claimSettlements.claimId, claims.id))
      .where(and(eq(claims.customerId, actor.customerId), sql`${claims.status} <> 'draft'`))
      .orderBy(desc(claims.createdAt), desc(claims.id))
      .limit(5);
    const unread = new Map<string, number>();
    if (rows.length > 0) {
      const counts = await db
        .select({ claimId: claimMessages.claimId, unread: unreadStaffMessages() })
        .from(claimMessages)
        .where(
          inArray(
            claimMessages.claimId,
            rows.map((r) => r.id),
          ),
        )
        .groupBy(claimMessages.claimId);
      for (const c of counts) unread.set(c.claimId, c.unread);
    }
    return rows.map((r) => ({
      reference: r.reference,
      policyReference: r.policyReference,
      incidentType: r.incidentType,
      status: r.status,
      incidentAt: r.incidentAt,
      submittedAt: r.submittedAt,
      settlement:
        r.settlementStatus && r.expectedOn
          ? {
              status: r.settlementStatus === "paid" ? "paid" : "scheduled",
              expectedOn: r.expectedOn,
              paidAt: r.paidAt,
            }
          : null,
      unread: unread.get(r.id) ?? 0,
    }));
  },
);
