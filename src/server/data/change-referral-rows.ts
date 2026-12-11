import { and, asc, desc, eq, isNotNull, ne, or, sql } from "drizzle-orm";

import { addDays, daysBetween } from "#/features/policy-changes/money";
import type { PolicyChangeRequest } from "#/features/policy-changes/request";
import { changeSummary } from "#/features/policy-changes/summary";
import { tierName } from "#/features/quote/labels";
import { todayIso } from "#/features/quote/schemas/dates";
import { formatPounds } from "#/features/rating/money";
import { REASON_LABELS, staffReasonLine } from "#/features/rating/reason-copy";
import { priceQuote, ratingHits, type QuoteItemRequest } from "#/features/rating/price-quote";
import { Tables } from "#/features/rating/tables";
import type { RatingInputs } from "#/features/rating/types";
import type {
  ChangePrice,
  ChangeReferralRow,
  ReferralCursor,
  ReferralHistoryEntry,
  StaffPerson,
} from "#/features/staff/referrals/types";
import type { Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import type { Db } from "#/server/db/client";
import {
  customers,
  policies,
  policyChanges,
  staffMembers,
  underwritingDecisions,
} from "#/server/db/schema";
import type { Product, ReasonCode } from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import {
  itemRequest,
  priceChange,
  type PricedChange,
  type Underwriting,
} from "#/server/policy-changes/price";
import { resolveChange, type ResolvedChange } from "#/server/policy-changes/resolve";

import { acceptedHit, approvalsFromHits, type NewApproval } from "./policy-approval-rows";
import { loadPolicyForChange, type StoredPolicy } from "./policy-change-rows";
import { getRatingTables, type RatingTables } from "./reference";

// The rows behind referred policy changes in the staff queue (6.11b, decisions 6 to 11): a change's
// context and price as a handler would approve it, the queue's change rows, the change page's
// pieces. The protected reads and the decide write are in change-referrals.ts.

/** An approval lasts 30 days from the decision, or to the day before the policy ends (decision 10) */
export const APPROVAL_DAYS = 30;

export function confirmBy(decidedAt: Date, endsOn: string): string {
  const days = addDays(todayIso(decidedAt), APPROVAL_DAYS);
  const lastDay = addDays(endsOn, -1);
  return days < lastDay ? days : lastDay;
}

const toMs = (column: unknown) => sql`date_trunc('milliseconds', ${column})`;
const msText = (column: unknown) =>
  sql<string>`to_char(date_trunc('milliseconds', ${column}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const person = (name: string | null, code: string | null): StaffPerson | null =>
  name && code ? { name, code } : null;

/** The change's request, the policy as it stands, and the change resolved, without locking */
export interface ChangeContext {
  stored: StoredPolicy;
  request: PolicyChangeRequest;
  resolved: ResolvedChange | null;
  tables: RatingTables;
  today: string;
}

export async function changeContext(
  tx: Tx,
  row: { policyId: string; request: unknown },
  now: Date,
  lock = false,
): Promise<ChangeContext | null> {
  const stored = await loadPolicyForChange(tx, row.policyId, { lock });
  if (!stored) return null;
  const request = row.request as PolicyChangeRequest;
  const resolved = await resolveChange(tx, request);
  // A version whose tables fail their check (a test's bare one) can't price: shown unpriced. Only
  // that check is caught; a database error still fails the read.
  let tables: RatingTables;
  try {
    tables = await getRatingTables(tx, stored.ratingVersionId);
  } catch (error) {
    if (error instanceof Error && /failed its check/.test(error.message)) return null;
    throw error;
  }
  return {
    stored,
    request,
    resolved: "refused" in resolved ? null : resolved,
    tables,
    today: todayIso(now),
  };
}

/**
 * The approvals a handler's approval would make: every referral rule the change trips, plus the
 * premium maximum when it's the only thing still in the way, up to `premiumPence` (null: the
 * preview, which doesn't know the loaded premium yet). Null when the change can't be priced.
 */
export function pendingFor(
  ctx: ChangeContext,
  premiumPence: number | null = null,
): NewApproval[] | null {
  if (!ctx.resolved) return null;
  let built;
  try {
    built = itemRequest(ctx.stored, ctx.tables, ctx.today, ctx.resolved);
  } catch {
    return null;
  }
  const t = new Tables(ctx.tables);
  const hits = ratingHits(t, built.request as RatingInputs).filter((h) => h.outcome === "referred");
  const pending = approvalsFromHits(hits, built.subjects);
  // The premium maximum only when it's what still stands once those rules are accepted
  const accepted = [
    ...(built.request.approvals ?? []),
    ...pending
      .map((a) => acceptedHit(a, built.subjects))
      .filter((a): a is NonNullable<typeof a> => a !== null),
  ];
  const item = priceQuote([
    { ...built.request, approvals: accepted, loadingPercent: undefined } as QuoteItemRequest,
  ]).items[0]!;
  const stillPremium = item.reasonCode === "premium_above_max";
  if (!stillPremium) return pending;
  return [
    ...pending,
    {
      reasonCode: "premium_above_max",
      subject: "policy",
      subjectKey: built.subjects.policyKey,
      driverId: null,
      approvedFigure: premiumPence,
    },
  ];
}

/** The change priced as a handler would approve it, with this loading; null when it can't be */
export function priceAsApproved(ctx: ChangeContext, loadingPercent: number): PricedChange | null {
  const pending = pendingFor(ctx);
  if (!pending || !ctx.resolved) return null;
  const underwriting: Underwriting = { pending, loadingPercent };
  const priced = priceChange(ctx.stored, ctx.resolved, ctx.tables, ctx.today, underwriting);
  return priced;
}

export function priceOf(
  ctx: ChangeContext,
  priced: PricedChange | null,
  ratingVersion: string,
): ChangePrice | null {
  if (!priced || priced.outcome !== "quoted") return null;
  const { policy } = ctx.stored;
  return {
    nowPence: priced.before.totalPence,
    afterPence: priced.after.totalPence,
    diffPence: priced.diffPence,
    settlement: priced.settlement,
    amountPence: priced.amountPence,
    priceLine: priced.priceLine,
    ratingVersion,
    daysLeft: daysBetween(ctx.today, policy.endsOn) + 1,
    termDays: daysBetween(policy.startsOn, policy.endsOn) + 1,
  };
}

/** The rule in staff words, with its figure from the change's own inputs */
export function staffReasonFor(ctx: ChangeContext, code: ReasonCode): string {
  let inputs: RatingInputs | null = null;
  try {
    if (ctx.resolved) {
      const built = itemRequest(ctx.stored, ctx.tables, ctx.today, ctx.resolved);
      inputs = built.request as RatingInputs;
    }
  } catch {
    inputs = null;
  }
  try {
    return staffReasonLine(code, {
      inputs: inputs ?? ({ product: "car", inputs: {} } as unknown as RatingInputs),
      params: (name) => {
        const value = ctx.tables.parameters[name];
        if (typeof value !== "number") throw new Error(`no ${name}`);
        return value;
      },
    });
  } catch {
    return REASON_LABELS[code];
  }
}

export function summaryOf(ctx: ChangeContext): string {
  const resolved = ctx.resolved;
  return changeSummary(ctx.request, {
    car:
      resolved?.kind === "car_replaced" ? `${resolved.car.make} ${resolved.car.model}` : undefined,
    removedDriver:
      ctx.request.kind === "driver_removed"
        ? ctx.stored.driverNames.get(ctx.request.driverId)
        : undefined,
  });
}

export const pounds = (pence: number) => formatPounds(pence).replace(".00", "");

/** The change beside what the policy has now, in staff words (decision 7) */
export function changeLines(ctx: ChangeContext): { now: string[]; asked: string[] } {
  const { stored, request, resolved } = ctx;
  if (stored.product === "car") {
    const v = stored.vehicle;
    const car = `${v.make} ${v.model}${v.registration ? ` · ${v.registration}` : ""} · Group ${v.insuranceGroup} · Value ${pounds(v.valuePence)}`;
    switch (request.kind) {
      case "car_replaced": {
        const c = resolved?.kind === "car_replaced" ? resolved.car : null;
        return {
          now: [car],
          asked: c
            ? [
                `${c.make} ${c.model}${request.registration ? ` · ${request.registration}` : ""} · ${c.year} · Group ${c.insuranceGroup} · Value ${pounds(c.valuePence)}`,
              ]
            : ["A car the catalogue no longer has"],
        };
      }
      case "driver_added": {
        const d = request.driver;
        return {
          now: [`${stored.driverNames.size} driver${stored.driverNames.size === 1 ? "" : "s"}`],
          asked: [
            `Add ${d.firstName} ${d.lastName}, born ${d.dateOfBirth}, ${d.relationship}, licence since ${d.licenceDate}`,
          ],
        };
      }
      case "driver_removed":
        return {
          now: [...stored.driverNames.values()],
          asked: [`Remove ${stored.driverNames.get(request.driverId) ?? "a driver"}`],
        };
      case "address":
        return {
          now: [`Kept at ${stored.postcode} · ${v.overnightLocation}`],
          asked: [`Kept at ${request.postcode} · ${request.overnightLocation}`],
        };
      case "cover":
        return {
          now: [
            `${tierName(stored.coverLevel)} · voluntary excess ${pounds(stored.voluntaryExcessPence)}`,
          ],
          asked: [
            `${tierName(request.coverLevel)} · voluntary excess ${pounds(request.voluntaryExcessPence)}`,
          ],
        };
      default:
        return { now: [], asked: [] };
    }
  }
  const p = stored.property;
  switch (request.kind) {
    case "home_contents":
      return {
        now: [
          `Contents ${pounds(p.contentsValuePence)} · valuables ${pounds(p.valuablesPence ?? 0)}`,
        ],
        asked: [
          `Contents ${pounds(request.contentsValuePence)} · valuables ${pounds(request.valuablesPence)}`,
        ],
      };
    case "home_security":
      return {
        now: [`${p.lockType} locks · ${p.hasAlarm ? (p.alarmType ?? "alarm") : "no alarm"}`],
        asked: ["New lock and alarm details"],
      };
    case "cover":
      return {
        now: [tierName(stored.coverLevel)],
        asked: [tierName(request.coverLevel)],
      };
    default:
      return { now: [], asked: [] };
  }
}

const notMine = (actor: Actor) =>
  actor.customerId === null ? undefined : ne(policyChanges.customerId, actor.customerId);

/** Name or policy reference, as plain text */
function searchFor(q: string) {
  if (!q) return undefined;
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return or(
    sql`(${customers.firstName} || ' ' || ${customers.lastName}) ilike ${like}`,
    sql`${policies.reference} ilike ${like}`,
  );
}

/** The handler's decision on a change (one at most) */
const handlerDecision = (db: Db | Tx) =>
  db
    .select({
      policyChangeId: underwritingDecisions.policyChangeId,
      id: underwritingDecisions.id,
      outcome: underwritingDecisions.outcome,
      reasonCode: underwritingDecisions.reasonCode,
      loadingPercent: underwritingDecisions.loadingPercent,
      decidedBy: underwritingDecisions.decidedBy,
      createdAt: underwritingDecisions.createdAt,
    })
    .from(underwritingDecisions)
    .where(
      and(
        isNotNull(underwritingDecisions.policyChangeId),
        isNotNull(underwritingDecisions.decidedBy),
      ),
    )
    .as("handler");

export interface SortedChangeRow extends ChangeReferralRow {
  sortAt: string;
  sortId: string;
}

/**
 * One page of referred changes for the queue, sorted as 6.11's quote rows are (waiting: oldest
 * sent first by the change's uuid; decided: newest decision first by its id), so the two merge.
 */
export async function listChangeRows(
  db: Db | Tx,
  actor: Actor,
  opts: {
    status: "waiting" | "approved" | "declined";
    product: "all" | Product;
    q: string;
    after?: ReferralCursor;
    limit: number;
  },
): Promise<SortedChangeRow[]> {
  const waiting = opts.status === "waiting";
  const handler = handlerDecision(db);
  const after = opts.after;
  const page = after
    ? waiting
      ? sql`(${toMs(policyChanges.createdAt)}, ${policyChanges.id}) > (${after.at}::timestamptz, ${after.id}::uuid)`
      : sql`(${toMs(handler.createdAt)}, ${handler.id}) < (${after.at}::timestamptz, ${after.id}::bigint)`
    : undefined;
  const sortAt = waiting ? policyChanges.createdAt : handler.createdAt;
  const sortId = waiting ? sql`${policyChanges.id}::text` : sql`${handler.id}::text`;
  const base = db
    .select({
      id: policyChanges.id,
      policyId: policyChanges.policyId,
      request: policyChanges.request,
      reasonCode: policyChanges.reasonCode,
      createdAt: policyChanges.createdAt,
      policyReference: policies.reference,
      product: policies.product,
      firstName: customers.firstName,
      lastName: customers.lastName,
      decisionOutcome: handler.outcome,
      decisionReason: handler.reasonCode,
      decisionLoading: handler.loadingPercent,
      decisionAt: handler.createdAt,
      deciderName: staffMembers.displayName,
      deciderCode: staffMembers.staffCode,
      sortAt: msText(sortAt),
      sortId: sql<string>`${sortId}`,
    })
    .from(policyChanges)
    .innerJoin(policies, eq(policies.id, policyChanges.policyId))
    .innerJoin(customers, eq(customers.id, policyChanges.customerId));
  const joined = waiting
    ? base.leftJoin(handler, eq(handler.policyChangeId, policyChanges.id))
    : base.innerJoin(handler, eq(handler.policyChangeId, policyChanges.id));
  const rows = await joined
    .leftJoin(staffMembers, eq(staffMembers.userId, handler.decidedBy))
    .where(
      and(
        notMine(actor),
        opts.product === "all" ? undefined : eq(policies.product, opts.product),
        searchFor(opts.q),
        waiting
          ? and(
              eq(policyChanges.status, "referred"),
              // A policy that has lapsed or ended takes its waiting change with it (decision 5)
              eq(policies.status, "active"),
              sql`${policies.endsOn} > (now() at time zone 'Europe/London')::date`,
            )
          : eq(handler.outcome, opts.status === "approved" ? "quoted" : "declined"),
        page,
      ),
    )
    .orderBy(
      ...(waiting
        ? [asc(toMs(policyChanges.createdAt)), asc(policyChanges.id)]
        : [desc(toMs(handler.createdAt)), desc(handler.id)]),
    )
    .limit(opts.limit);

  const now = new Date();
  const out: SortedChangeRow[] = [];
  for (const r of rows) {
    // A policy whose rows can't be rated (a test's bare one) still lists, unpriced
    const ctx = await changeContext(db as Tx, r, now);
    const code = r.reasonCode as ReasonCode;
    let nowPence: number | null = null;
    let afterPence: number | null = null;
    let summary = changeSummary(r.request as PolicyChangeRequest);
    let staffReason = REASON_LABELS[code];
    if (ctx) {
      summary = summaryOf(ctx);
      staffReason = staffReasonFor(ctx, code);
      const priced = priceAsApproved(ctx, 0);
      if (priced?.outcome === "quoted") {
        nowPence = priced.before.totalPence;
        afterPence = priced.after.totalPence;
      }
    }
    const decided = person(r.deciderName, r.deciderCode);
    out.push({
      kind: "change",
      changeId: r.id,
      policyReference: r.policyReference,
      product: r.product as Product,
      summary,
      customerName: `${r.firstName} ${r.lastName}`,
      reasonCode: code,
      staffReason,
      nowPence,
      afterPence,
      sentAt: r.createdAt,
      decision:
        !waiting && decided && r.decisionAt
          ? {
              outcome: r.decisionOutcome as "quoted" | "declined",
              loadingPercent: r.decisionLoading,
              reasonCode: r.decisionReason as ReasonCode | null,
              by: decided,
              at: r.decisionAt,
            }
          : null,
      sortAt: r.sortAt,
      sortId: r.sortId,
    });
  }
  return out;
}

/** The change and its customer, or NOT_FOUND; only changes that were sent for review */
export async function findChange(tx: Tx, id: string, lock = false) {
  const query = tx
    .select({
      id: policyChanges.id,
      policyId: policyChanges.policyId,
      customerId: policyChanges.customerId,
      kind: policyChanges.kind,
      request: policyChanges.request,
      status: policyChanges.status,
      reasonCode: policyChanges.reasonCode,
      fromVersion: policyChanges.fromVersion,
      createdAt: policyChanges.createdAt,
    })
    .from(policyChanges)
    .where(
      and(
        eq(policyChanges.id, id),
        sql`exists (select 1 from underwriting_decisions d where d.policy_change_id = ${policyChanges.id})`,
      ),
    );
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw new AuthzError("NOT_FOUND");
  return row;
}

export async function historyOf(tx: Tx, changeId: string): Promise<ReferralHistoryEntry[]> {
  const rows = await tx
    .select({
      outcome: underwritingDecisions.outcome,
      reasonCode: underwritingDecisions.reasonCode,
      loadingPercent: underwritingDecisions.loadingPercent,
      note: underwritingDecisions.note,
      createdAt: underwritingDecisions.createdAt,
      name: staffMembers.displayName,
      code: staffMembers.staffCode,
    })
    .from(underwritingDecisions)
    .leftJoin(staffMembers, eq(staffMembers.userId, underwritingDecisions.decidedBy))
    .where(eq(underwritingDecisions.policyChangeId, changeId))
    .orderBy(asc(underwritingDecisions.createdAt), asc(underwritingDecisions.id));
  return rows.map((d) => ({
    outcome: d.outcome as ReferralHistoryEntry["outcome"],
    reasonCode: d.reasonCode as ReasonCode | null,
    loadingPercent: d.loadingPercent,
    by: person(d.name, d.code) ?? "rater",
    note: d.note,
    at: d.createdAt,
  }));
}

export const VIEW_STATUSES = [
  "referred",
  "approved",
  "declined",
  "withdrawn",
  "applied",
  "abandoned",
];
