import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import { ageOn, todayIso } from "#/features/quote/schemas/dates";
import { ipt } from "#/features/rating/money";
import { priceQuote, type PricedItem } from "#/features/rating/price-quote";
import { formatPounds } from "#/features/rating/money";
import {
  REASON_CODES_BY_PRODUCT,
  REASON_COPY,
  staffReasonLine,
} from "#/features/rating/reason-copy";
import type { RatingInputs } from "#/features/rating/types";
import {
  OVER_DAYS,
  REFERRAL_PAGE_SIZE,
  REFERRAL_PRODUCT_FILTERS,
  REFERRAL_STATUS_FILTERS,
  REFERRAL_TYPE_FILTERS,
  type QueuePage,
  type QueueRow,
  type ReferralHistoryEntry,
  type ReferralPage,
  type ReferralPreview,
  type ReferralPrice,
  type ReferralRisk,
  type ReferralRow,
  type ReferralView,
  type StaffPerson,
  HELD_COVER_STAFF,
  REFERRAL_DECIDED,
  type ReferralDecided,
} from "#/features/staff/referrals/types";
import { NOT_FRESH } from "#/features/staff/types";
import { ukDateFormat } from "#/lib/uk-date";
import type { ValidationFailure } from "#/lib/validation";
import { authUrls } from "#/server/auth/origins";
import { getAuthEnv } from "#/server/env";
import { queueEmail } from "#/server/jobs/email";
import { audit } from "#/server/audit/audit";
import { assertNoConflict, requireFresh, requirePermission, type Actor } from "#/server/auth/actor";
import { AuthzError } from "#/server/auth/errors";
import type { Db } from "#/server/db/client";
import {
  auditLog,
  businesses,
  customers,
  drivers,
  properties,
  quoteItemAddons,
  quoteItemFactors,
  quoteItemOptions,
  quoteItems,
  quotes,
  ratingVersions,
  staffMembers,
  underwritingDecisions,
  users,
  vehicles,
} from "#/server/db/schema";
import {
  reasonCodes,
  type CoverLevel,
  type Product,
  type ReasonCode,
} from "#/server/db/schema/values";
import { withTx, type Tx } from "#/server/db/tx";

import { defineRead, defineWrite, rejected } from "./define";
import { notify } from "./notification-rows";
import { VALID_DAYS } from "./save-quote";
import { getRatingTables } from "./reference";
import { listChangeRows } from "./change-referral-rows";
import { heldCoverSql, itemRequest, paramOr, retotal, waitingCount } from "./referral-rows";

// The staff referral queue's reads (6.11): quote items the rater referred, decided item by item.
// Never a renewal item, and never the staff member's own quotes. The decide write is further down.

/** Times compared at millisecond precision: a JS Date, and so the browser, has no microseconds */
const toMs = (column: unknown) => sql`date_trunc('milliseconds', ${column})`;
const msText = (column: unknown) =>
  sql<string>`to_char(date_trunc('milliseconds', ${column}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const notMine = (actor: Actor) =>
  actor.customerId === null ? undefined : ne(quotes.customerId, actor.customerId);
const newBusiness = isNull(quoteItems.renewalOfPolicyId);
const notHeldCover = heldCoverSql(quoteItems.id, quotes.customerId);

/** Referred by the rater: an item still referred, or one with the rater's `referred` decision */
const wasReferred = (tx: Db | Tx) =>
  or(
    eq(quoteItems.outcome, "referred"),
    exists(
      tx
        .select({ one: sql`1` })
        .from(underwritingDecisions)
        .where(
          and(
            eq(underwritingDecisions.quoteItemId, quoteItems.id),
            eq(underwritingDecisions.outcome, "referred"),
          ),
        ),
    ),
  );

/** The rule that referred the item: the rater's first `referred` decision, else the item's own */
const referredReason = sql<string>`coalesce(
  (select d.reason_code from underwriting_decisions d
    where d.quote_item_id = ${quoteItems.id} and d.outcome = 'referred'
    order by d.created_at, d.id limit 1),
  ${quoteItems.reasonCode})`;

const cursorSchema = z.object({ at: z.iso.datetime(), id: z.string().min(1).max(64) });

const person = (name: string | null, code: string | null): StaffPerson | null =>
  name && code ? { name, code } : null;

const titleCase = (s: string) => s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const wholePounds = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});
const district = (postcode: string) => postcode.trim().toUpperCase().split(/\s+/)[0] ?? postcode;

interface Details {
  car: Map<string, typeof vehicles.$inferSelect>;
  drivers: Map<string, (typeof drivers.$inferSelect)[]>;
  home: Map<string, typeof properties.$inferSelect>;
  business: Map<string, typeof businesses.$inferSelect>;
}

/** The detail rows of these items, in four queries */
async function detailsOf(db: Db | Tx, ids: string[]): Promise<Details> {
  if (ids.length === 0)
    return { car: new Map(), drivers: new Map(), home: new Map(), business: new Map() };
  const [cars, driverRows, homes, firms] = await Promise.all([
    db.select().from(vehicles).where(inArray(vehicles.quoteItemId, ids)),
    db
      .select()
      .from(drivers)
      .where(inArray(drivers.quoteItemId, ids))
      .orderBy(sql`${drivers.isMain} desc`, asc(drivers.createdAt), asc(drivers.id)),
    db.select().from(properties).where(inArray(properties.quoteItemId, ids)),
    db.select().from(businesses).where(inArray(businesses.quoteItemId, ids)),
  ]);
  const byItem = new Map<string, (typeof drivers.$inferSelect)[]>();
  for (const d of driverRows) byItem.set(d.quoteItemId, [...(byItem.get(d.quoteItemId) ?? []), d]);
  return {
    car: new Map(cars.map((c) => [c.quoteItemId, c])),
    drivers: byItem,
    home: new Map(homes.map((h) => [h.quoteItemId, h])),
    business: new Map(firms.map((b) => [b.quoteItemId, b])),
  };
}

/** "Porsche 911 · KR23 PZX", "5-bed detached · GU4", "Florist · £6,200,000 turnover" */
function riskLineOf(d: Details, id: string, product: string): string {
  const car = d.car.get(id);
  if (product === "car" && car) {
    const name = `${car.make} ${car.model}`;
    return car.registration ? `${name} · ${car.registration}` : name;
  }
  const home = d.home.get(id);
  if (product === "home" && home) {
    return `${home.bedrooms}-bed ${home.propertyType} · ${district(home.postcode)}`;
  }
  const firm = d.business.get(id);
  if (product === "business" && firm) {
    return `${titleCase(firm.tradeClass)} · ${wholePounds.format(firm.turnoverPence / 100)} turnover`;
  }
  return titleCase(product);
}

/** The inputs a rule reads, from the detail rows (enough for staffReasonLine's figures) */
function factsInputs(d: Details, id: string, product: string): RatingInputs | null {
  const car = d.car.get(id);
  if (product === "car" && car) {
    const pastClaims = (d.drivers.get(id) ?? []).reduce((sum, x) => sum + x.pastClaims, 0);
    return {
      product: "car",
      inputs: {
        vehicle: { insuranceGroup: car.insuranceGroup, valuePence: car.valuePence },
        pastClaims,
      },
    } as unknown as RatingInputs;
  }
  const home = d.home.get(id);
  if (product === "home" && home) {
    return { product: "home", inputs: home } as unknown as RatingInputs;
  }
  const firm = d.business.get(id);
  if (product === "business" && firm) {
    return { product: "business", inputs: firm } as unknown as RatingInputs;
  }
  return null;
}

/** The item's rating version, or null when it can't be loaded (a test's bare version) */
async function tablesOf(db: Db | Tx, ratingVersionId: string) {
  try {
    return await getRatingTables(db, ratingVersionId);
  } catch {
    return null;
  }
}

async function staffReason(
  db: Db | Tx,
  code: ReasonCode,
  inputs: RatingInputs | null,
  ratingVersionId: string,
): Promise<string> {
  const tables = await tablesOf(db, ratingVersionId);
  return staffReasonLine(code, {
    inputs: inputs ?? ({ product: "car", inputs: {} } as unknown as RatingInputs),
    params: (name) => {
      const value = tables?.parameters[name];
      if (typeof value !== "number") throw new Error(`no ${name}`);
      return value;
    },
  });
}

/** The item's own line at its cover level, before any bundle or multi-policy saving */
async function itemLine(
  db: Db | Tx,
  ratingVersionId: string,
  premiumPence: number,
  addonsPence: number,
): Promise<{ iptPence: number; feePence: number; totalPence: number }> {
  const tables = await tablesOf(db, ratingVersionId);
  const iptPence = tables ? ipt(premiumPence + addonsPence, paramOr(tables, "ipt_rate", 0)) : 0;
  const feePence = tables ? paramOr(tables, "fee_pence", 0) : 0;
  return { iptPence, feePence, totalPence: premiumPence + addonsPence + iptPence + feePence };
}

async function selectedAddonsPence(db: Db | Tx, ids: string[]): Promise<Map<string, number>> {
  const sums = new Map<string, number>();
  if (ids.length === 0) return sums;
  const rows = await db
    .select({ id: quoteItemAddons.quoteItemId, pence: quoteItemAddons.annualPricePence })
    .from(quoteItemAddons)
    .where(and(inArray(quoteItemAddons.quoteItemId, ids), eq(quoteItemAddons.selected, true)));
  for (const r of rows) sums.set(r.id, (sums.get(r.id) ?? 0) + r.pence);
  return sums;
}

/** Name or reference, matched as plain text: % and _ are taken literally */
function searchFor(q: string) {
  if (!q) return undefined;
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return or(
    sql`(${customers.firstName} || ' ' || ${customers.lastName}) ilike ${like}`,
    sql`${quotes.reference} ilike ${like}`,
  );
}

/** Each item's latest decision, as a subquery */
const latestDecision = (db: Db | Tx) =>
  db
    .selectDistinctOn([underwritingDecisions.quoteItemId], {
      quoteItemId: underwritingDecisions.quoteItemId,
      id: underwritingDecisions.id,
      outcome: underwritingDecisions.outcome,
      reasonCode: underwritingDecisions.reasonCode,
      loadingPercent: underwritingDecisions.loadingPercent,
      decidedBy: underwritingDecisions.decidedBy,
      createdAt: underwritingDecisions.createdAt,
    })
    .from(underwritingDecisions)
    // A policy change's decisions (6.11b) have no item; they're read by change-referrals.ts
    .where(isNotNull(underwritingDecisions.quoteItemId))
    .orderBy(
      underwritingDecisions.quoteItemId,
      desc(underwritingDecisions.createdAt),
      desc(underwritingDecisions.id),
    )
    .as("latest");

const listSchema = z.object({
  status: z.enum(REFERRAL_STATUS_FILTERS).default("waiting"),
  product: z.enum(REFERRAL_PRODUCT_FILTERS).default("all"),
  /** A customer's name or a quote reference (preview check) */
  q: z.string().trim().max(80).default(""),
  after: cursorSchema.optional(),
});
type ListInput = z.infer<typeof listSchema>;

interface SortedQuoteRow extends ReferralRow {
  sortAt: string;
  sortId: string;
}

/**
 * Up to `limit` referred quote items after the cursor, in the queue's order, each with its sort
 * key. Waiting leaves out cover the customer has since bought (6.1c decision 21, 6.11b decision 18).
 */
async function listQuoteRows(
  actor: Actor,
  { status, product, q, after }: ListInput,
  db: Db | Tx,
  limit: number,
): Promise<SortedQuoteRow[]> {
  const waiting = status === "waiting";
  // The cursor's id is the item's uuid while waiting, the decision's bigint once decided: one
  // from the other filter, or a tampered one, is refused before it reaches a cast
  if (after && !(waiting ? z.uuid().safeParse(after.id).success : /^[0-9]{1,18}$/.test(after.id))) {
    throw new AuthzError("NOT_FOUND");
  }
  const latest = latestDecision(db);
  // Waiting: oldest first by when it was referred. Decided: newest decision first (decision 3)
  const sortAt = waiting ? quoteItems.createdAt : latest.createdAt;
  const sortId = waiting ? quoteItems.id : sql`${latest.id}::text`;
  const page = after
    ? waiting
      ? sql`(${toMs(quoteItems.createdAt)}, ${quoteItems.id}) > (${after.at}::timestamptz, ${after.id}::uuid)`
      : sql`(${toMs(latest.createdAt)}, ${latest.id}) < (${after.at}::timestamptz, ${after.id}::bigint)`
    : undefined;

  const rows = await db
    .select({
      quoteItemId: quoteItems.id,
      quoteId: quotes.id,
      quoteReference: quotes.reference,
      product: quoteItems.product,
      ratingVersionId: quoteItems.ratingVersionId,
      referredAt: quoteItems.createdAt,
      reasonCode: referredReason,
      coverLevel: quoteItemOptions.coverLevel,
      premiumPence: quoteItemOptions.annualPremiumPence,
      firstName: customers.firstName,
      lastName: customers.lastName,
      bundle: sql<boolean>`(select count(*) from quote_items o where o.quote_id = ${quotes.id}) > 1`,
      decisionOutcome: latest.outcome,
      decisionReason: latest.reasonCode,
      decisionLoading: latest.loadingPercent,
      decisionAt: latest.createdAt,
      deciderName: staffMembers.displayName,
      deciderCode: staffMembers.staffCode,
      sortAtMs: msText(sortAt),
      sortId: sql<string>`${sortId}::text`,
    })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .innerJoin(customers, eq(customers.id, quotes.customerId))
    .innerJoin(latest, eq(latest.quoteItemId, quoteItems.id))
    .leftJoin(staffMembers, eq(staffMembers.userId, latest.decidedBy))
    .leftJoin(
      quoteItemOptions,
      and(
        eq(quoteItemOptions.id, quoteItems.selectedOptionId),
        eq(quoteItemOptions.quoteItemId, quoteItems.id),
      ),
    )
    .where(
      and(
        newBusiness,
        notMine(actor),
        product === "all" ? undefined : eq(quoteItems.product, product),
        searchFor(q),
        waiting
          ? and(eq(quoteItems.outcome, "referred"), notHeldCover)
          : and(
              isNotNull(latest.decidedBy),
              eq(latest.outcome, status === "approved" ? "quoted" : "declined"),
              wasReferred(db),
            ),
        page,
      ),
    )
    .orderBy(
      ...(waiting
        ? [asc(toMs(quoteItems.createdAt)), asc(quoteItems.id)]
        : [desc(toMs(latest.createdAt)), desc(latest.id)]),
    )
    .limit(limit);

  const shown = rows;
  const ids = shown.map((r) => r.quoteItemId);
  const [details, addons] = await Promise.all([detailsOf(db, ids), selectedAddonsPence(db, ids)]);
  const now = Date.now();
  const out: SortedQuoteRow[] = [];
  for (const r of shown) {
    const code = r.reasonCode as ReasonCode;
    const decided = person(r.deciderName, r.deciderCode);
    const line =
      r.premiumPence === null
        ? null
        : await itemLine(db, r.ratingVersionId, r.premiumPence, addons.get(r.quoteItemId) ?? 0);
    out.push({
      quoteItemId: r.quoteItemId,
      quoteReference: r.quoteReference,
      product: r.product as Product,
      riskLine: riskLineOf(details, r.quoteItemId, r.product),
      customerName: `${r.firstName} ${r.lastName}`,
      reasonCode: code,
      staffReason: await staffReason(
        db,
        code,
        factsInputs(details, r.quoteItemId, r.product),
        r.ratingVersionId,
      ),
      coverLevel: (r.coverLevel as CoverLevel | null) ?? null,
      pricePence: line?.totalPence ?? null,
      referredAt: r.referredAt,
      overThirtyDays: now - r.referredAt.getTime() > OVER_DAYS * 86_400_000,
      bundle: r.bundle,
      decision:
        !waiting && decided
          ? {
              outcome: r.decisionOutcome as "quoted" | "declined",
              loadingPercent: r.decisionLoading,
              reasonCode: r.decisionReason as ReasonCode | null,
              by: decided,
              at: r.decisionAt,
            }
          : null,
      sortAt: r.sortAtMs,
      sortId: r.sortId,
    });
  }
  return out;
}

const withoutSort = <R extends { sortAt: string; sortId: string }>({
  sortAt: _at,
  sortId: _id,
  ...row
}: R): Omit<R, "sortAt" | "sortId"> => row;

export const staffListReferrals = defineRead(
  "referrals.read",
  listSchema,
  async (actor, input, db): Promise<ReferralPage> => {
    const rows = await listQuoteRows(actor, input, db, REFERRAL_PAGE_SIZE + 1);
    const shown = rows.slice(0, REFERRAL_PAGE_SIZE);
    const last = shown.at(-1);
    return {
      rows: shown.map(withoutSort),
      next: rows.length > REFERRAL_PAGE_SIZE && last ? { at: last.sortAt, id: last.sortId } : null,
    };
  },
);

/**
 * The queue (6.11b, decision 6): referred quote items and referred policy changes, filtered by
 * type, in one order. Each kind brings a page after the cursor; the two merge on the sort key, which
 * both share (waiting: when it was referred, then a uuid; decided: the decision's time and id).
 */
export const staffListQueue = defineRead(
  "referrals.read",
  listSchema.extend({ type: z.enum(REFERRAL_TYPE_FILTERS).default("all") }),
  async (actor, input, db): Promise<QueuePage> =>
    withTx(db, async (tx) => {
      const waiting = input.status === "waiting";
      if (
        input.after &&
        !(waiting
          ? z.uuid().safeParse(input.after.id).success
          : /^[0-9]{1,18}$/.test(input.after.id))
      ) {
        throw new AuthzError("NOT_FOUND");
      }
      const limit = REFERRAL_PAGE_SIZE + 1;
      const [quoteRows, changeRows] = await Promise.all([
        input.type === "change" ? [] : listQuoteRows(actor, input, tx, limit),
        input.type === "quote"
          ? []
          : listChangeRows(tx, actor, {
              status: input.status,
              product: input.product === "business" ? "business" : input.product,
              q: input.q,
              after: input.after,
              limit,
            }),
      ]);
      const before = (a: { sortAt: string; sortId: string }, b: typeof a) => {
        if (a.sortAt !== b.sortAt) return waiting ? a.sortAt < b.sortAt : a.sortAt > b.sortAt;
        if (waiting) return a.sortId < b.sortId;
        return BigInt(a.sortId) > BigInt(b.sortId);
      };
      const merged = [
        ...quoteRows.map((r) => ({ ...r, kind: "quote" as const })),
        ...changeRows,
      ].sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0));
      const shown = merged.slice(0, REFERRAL_PAGE_SIZE);
      const last = shown.at(-1);
      return {
        rows: shown.map(withoutSort) as QueueRow[],
        next:
          merged.length > REFERRAL_PAGE_SIZE && last ? { at: last.sortAt, id: last.sortId } : null,
      };
    }),
);

export const staffReferralCount = defineRead(
  "referrals.read",
  z.object({}),
  async (actor, _input, db): Promise<{ waiting: number }> => ({
    waiting: await waitingCount(db, actor),
  }),
);

const referenceSchema = z.string().regex(/^KRB-Q-[0-9]{5}$/);

/** The referral's item row, or NOT_FOUND; the caller checks the conflict */
async function findReferral(tx: Tx, where: ReturnType<typeof and>) {
  const [row] = await tx
    .select({
      id: quoteItems.id,
      quoteId: quoteItems.quoteId,
      product: quoteItems.product,
      outcome: quoteItems.outcome,
      reasonCode: referredReason,
      ratingVersionId: quoteItems.ratingVersionId,
      selectedOptionId: quoteItems.selectedOptionId,
      startDate: quoteItems.startDate,
      createdAt: quoteItems.createdAt,
      quoteReference: quotes.reference,
      customerId: quotes.customerId,
      heldCover: sql<boolean>`not (${notHeldCover})`,
    })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(and(where, newBusiness, wasReferred(tx)));
  if (!row) throw new AuthzError("NOT_FOUND");
  return row;
}

function riskOf(d: Details, id: string, product: string, savedOn: string): ReferralRisk | null {
  const car = d.car.get(id);
  if (product === "car" && car) {
    return {
      kind: "car",
      make: car.make,
      model: car.model,
      registration: car.registration,
      year: car.year,
      fuelType: car.fuelType,
      valuePence: car.valuePence,
      insuranceGroup: car.insuranceGroup,
      annualMileage: car.annualMileage,
      usage: car.usage,
      overnightLocation: car.overnightLocation,
      drivers: (d.drivers.get(id) ?? []).map((x) => ({
        name: `${x.firstName} ${x.lastName}`,
        isMain: x.isMain,
        age: ageOn(x.dateOfBirth, savedOn),
        licenceYears: x.licenceYears,
        pastClaims: x.pastClaims,
        relationship: x.relationship,
      })),
    };
  }
  const home = d.home.get(id);
  if (product === "home" && home) {
    return {
      kind: "home",
      propertyType: home.propertyType,
      bedrooms: home.bedrooms,
      yearBuilt: home.yearBuilt,
      rebuildCostPence: home.rebuildCostPence,
      contentsValuePence: home.contentsValuePence,
      hasAlarm: home.hasAlarm,
      lockType: home.lockType,
      pastClaims: home.pastClaims,
      postcodeDistrict: district(home.postcode),
    };
  }
  const firm = d.business.get(id);
  if (product === "business" && firm) {
    return {
      kind: "business",
      tradeClass: firm.tradeClass,
      turnoverPence: firm.turnoverPence,
      employees: firm.employees,
      coverSections: firm.coverSections,
    };
  }
  return null;
}

export const staffGetReferral = defineRead(
  "referrals.read",
  z.object({ reference: referenceSchema, product: z.enum(["car", "home", "business"]) }),
  async (actor, { reference, product }, db): Promise<ReferralView> =>
    // One transaction, so the view is recorded only if the read succeeds (4.5b)
    withTx(db, async (tx) => {
      const item = await findReferral(
        tx,
        and(eq(quotes.reference, reference), eq(quoteItems.product, product)),
      );
      assertNoConflict(actor, item.customerId);

      const [owner] = await tx
        .select({
          firstName: customers.firstName,
          lastName: customers.lastName,
          phone: customers.phone,
          email: users.email,
        })
        .from(customers)
        .innerJoin(users, eq(users.id, customers.userId))
        .where(eq(customers.id, item.customerId));
      const siblings = await tx
        .select({ id: quoteItems.id, product: quoteItems.product, outcome: quoteItems.outcome })
        .from(quoteItems)
        .where(and(eq(quoteItems.quoteId, item.quoteId), ne(quoteItems.id, item.id)));
      const details = await detailsOf(tx, [item.id, ...siblings.map((s) => s.id)]);
      const savedOn = todayIso(item.createdAt);

      const decisions = await tx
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
        .where(eq(underwritingDecisions.quoteItemId, item.id))
        .orderBy(asc(underwritingDecisions.createdAt), asc(underwritingDecisions.id));
      const history: ReferralHistoryEntry[] = decisions.map((d) => ({
        outcome: d.outcome as ReferralHistoryEntry["outcome"],
        reasonCode: d.reasonCode as ReasonCode | null,
        loadingPercent: d.loadingPercent,
        by: person(d.name, d.code) ?? "rater",
        note: d.note,
        at: d.createdAt,
      }));

      let price: ReferralPrice | null = null;
      if (item.selectedOptionId) {
        const [option] = await tx
          .select()
          .from(quoteItemOptions)
          .where(eq(quoteItemOptions.id, item.selectedOptionId));
        const addonRows = await tx
          .select({ addon: quoteItemAddons.addon, pence: quoteItemAddons.annualPricePence })
          .from(quoteItemAddons)
          .where(and(eq(quoteItemAddons.quoteItemId, item.id), eq(quoteItemAddons.selected, true)))
          .orderBy(asc(quoteItemAddons.addon));
        const [version] = await tx
          .select({ product: ratingVersions.product, version: ratingVersions.version })
          .from(ratingVersions)
          .where(eq(ratingVersions.id, item.ratingVersionId));
        const addonsPence = addonRows.reduce((sum, a) => sum + a.pence, 0);
        const line = await itemLine(
          tx,
          item.ratingVersionId,
          option!.annualPremiumPence,
          addonsPence,
        );
        const approved = [...history]
          .reverse()
          .find((h) => h.outcome === "quoted" && h.by !== "rater");
        // As the decision totals it: this item quoted beside the quote's other quoted items, with the
        // bundle discount or the multi-policy saving (preview check: the card showed £3,083.32 while
        // the toast and the customer showed £2,836.65)
        let saved = { savingPence: 0, savingLabel: null as string | null, ...line };
        try {
          const totals = await retotal(tx, item.quoteId, todayIso(new Date()), {
            quoteItemId: item.id,
            item: {
              outcome: "quoted",
              selected: { premiumPence: option!.annualPremiumPence, addonsPence },
            } as PricedItem,
          });
          const own = totals.lines.get(item.product as Product);
          if (own) {
            saved = {
              savingPence: own.discountPence,
              savingLabel:
                own.discountPence === 0
                  ? null
                  : totals.lines.size > 1
                    ? "Bundle discount"
                    : "Multi-policy saving",
              iptPence: own.iptPence,
              feePence: own.feePence,
              totalPence: own.totalPence,
            };
          }
        } catch {
          // A test's bare rating version can't be loaded: the line before any saving stands
        }
        price = {
          coverLevel: option!.coverLevel as CoverLevel,
          premiumPence: option!.annualPremiumPence,
          addons: addonRows.map((a) => ({ addon: a.addon, pricePence: a.pence })),
          ...saved,
          ratingVersion: `${version!.product} v${version!.version}`,
          loadingPercent: approved?.loadingPercent ?? null,
        };
      }

      const sibling = siblings[0];
      const code = item.reasonCode as ReasonCode;
      const view: ReferralView = {
        heldCover: item.outcome === "referred" && item.heldCover,
        quoteItemId: item.id,
        quoteReference: item.quoteReference,
        product: item.product as Product,
        outcome: item.outcome as ReferralView["outcome"],
        reasonCode: code,
        staffReason: await staffReason(
          tx,
          code,
          factsInputs(details, item.id, item.product),
          item.ratingVersionId,
        ),
        referredAt: item.createdAt,
        startDate: item.startDate,
        customer: {
          name: `${owner!.firstName} ${owner!.lastName}`,
          firstName: owner!.firstName,
          email: owner!.email,
          mobile: owner!.phone,
        },
        risk: riskOf(details, item.id, item.product, savedOn),
        riskLine: riskLineOf(details, item.id, item.product),
        price,
        sibling: sibling
          ? {
              product: sibling.product as Product,
              riskLine: riskLineOf(details, sibling.id, sibling.product),
              outcome: sibling.outcome as ReferralView["outcome"],
            }
          : null,
        history,
      };

      // One referral.viewed per person per referral per 15 minutes (6.10's claim.viewed rule), so
      // the page's refresh doesn't flood the log (decision 8)
      const [recent] = await tx
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.entityType, "quote_item"),
            eq(auditLog.entityId, item.id),
            eq(auditLog.action, "referral.viewed"),
            eq(auditLog.actorUserId, actor.userId),
            sql`${auditLog.createdAt} > now() - interval '15 minutes'`,
          ),
        )
        .limit(1);
      if (!recent) await audit(tx, { actor, action: "referral.viewed", entityId: item.id });
      return view;
    }),
);

export const staffPreviewReferral = defineRead(
  "referrals.decide",
  z.object({ quoteItemId: z.uuid(), loadingPercent: z.number().int().min(0).max(100) }),
  async (actor, { quoteItemId, loadingPercent }, db): Promise<ReferralPreview> =>
    withTx(db, async (tx) => {
      const item = await findReferral(tx, eq(quoteItems.id, quoteItemId));
      assertNoConflict(actor, item.customerId);
      if (item.outcome !== "referred") throw new AuthzError("NOT_FOUND");
      const built = await itemRequest(tx, quoteItemId);
      if (!built) throw new AuthzError("NOT_FOUND");
      const priced = priceQuote([{ ...built.request, loadingPercent, underwriterApproved: true }])
        .items[0]!;
      if (priced.outcome !== "quoted") throw new AuthzError("NOT_FOUND");
      const totals = await retotal(tx, item.quoteId, todayIso(new Date()), {
        quoteItemId,
        item: priced,
      });
      const line = totals.lines.get(item.product as Product)!;
      return { premiumPence: priced.selected!.premiumPence, totalPence: line.totalPence };
    }),
);

// Deciding a referral (6.11, decisions 10–12 and 15)

const LOADING = "Enter a whole number from 0 to 100.";
const CHOOSE_REASON = "Choose a reason for this product.";
const note = z.string().trim().max(500, "Keep the note to 500 characters.").optional();
const decisionSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("approve"),
    quoteItemId: z.uuid(),
    loadingPercent: z.number(LOADING).int(LOADING).min(0, LOADING).max(100, LOADING),
    note,
  }),
  z.object({
    decision: z.literal("decline"),
    quoteItemId: z.uuid(),
    reasonCode: z.enum(reasonCodes, "Choose a reason."),
    note,
  }),
]);

/** Deciding needs a fresh sign-in (decision 11): the page asks "Confirm it's you" and retries */
async function freshOrConfirm(actor: Actor): Promise<ValidationFailure | null> {
  requirePermission(actor, "referrals.decide");
  try {
    requireFresh(actor);
  } catch {
    return { code: "VALIDATION", message: NOT_FRESH, fields: {} };
  }
  return null;
}

const LONG_DAY = ukDateFormat({
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

const productWord = (product: string) =>
  product === "car" ? "Car" : product === "home" ? "Home" : "Business";

/** Once the quote's last referred item is decided: one bell and one email for the quote */
async function tellCustomer(tx: Tx, quoteId: string, totalPence: number, validUntil: Date) {
  const [owner] = await tx
    .select({
      userId: customers.userId,
      firstName: customers.firstName,
      email: users.email,
      reference: quotes.reference,
    })
    .from(quotes)
    .innerJoin(customers, eq(customers.id, quotes.customerId))
    .innerJoin(users, eq(users.id, customers.userId))
    .where(eq(quotes.id, quoteId));
  const items = await tx
    .select({
      id: quoteItems.id,
      product: quoteItems.product,
      outcome: quoteItems.outcome,
      reasonCode: quoteItems.reasonCode,
    })
    .from(quoteItems)
    .where(eq(quoteItems.quoteId, quoteId))
    .orderBy(asc(quoteItems.product));
  const details = await detailsOf(
    tx,
    items.map((i) => i.id),
  );
  const lines = items.map((i) => {
    const what = `${productWord(i.product)} · ${riskLineOf(details, i.id, i.product)}`;
    if (i.outcome === "quoted") return `${what}: approved`;
    const reason = i.reasonCode ? REASON_COPY[i.reasonCode as ReasonCode].customer : null;
    return reason ? `${what}: we can’t offer cover. ${reason}` : `${what}: we can’t offer cover`;
  });
  const anyQuoted = items.some((i) => i.outcome === "quoted");

  await notify(tx, {
    userId: owner!.userId,
    type: "referral.decided",
    title: "Your quote has been reviewed",
    body: anyQuoted
      ? "Good news: we can offer you cover."
      : "Sorry, we can't offer cover this time.",
    linkPath: SAVED_QUOTES_PATH,
  });
  const url = `${authUrls(getAuthEnv()).baseURL}${SAVED_QUOTES_PATH}`;
  await queueEmail(tx, {
    to: owner!.email,
    template: anyQuoted ? "referral_approved" : "referral_declined",
    params: anyQuoted
      ? {
          name: owner!.firstName,
          quoteReference: owner!.reference,
          items: lines.join("\n"),
          total: formatPounds(totalPence),
          validUntil: LONG_DAY.format(validUntil),
          url,
        }
      : { name: owner!.firstName, quoteReference: owner!.reference, items: lines.join("\n"), url },
    idempotencyKey: `referral-decided:${quoteId}`,
  });
}

export const SAVED_QUOTES_PATH = "/quote/retrieve";

export const staffDecideReferral = defineWrite(
  decisionSchema,
  { idempotent: { action: "referral.decide" }, before: freshOrConfirm },
  async (actor, input, tx): Promise<ReferralDecided | ReturnType<typeof rejected>> => {
    requirePermission(actor, "referrals.decide");
    const now = new Date();
    const today = todayIso(now);

    // The quote first, then the item: a bundle's two decisions take turns, so the second sees the
    // first's totals and only the last one tells the customer
    const [found] = await tx
      .select({ quoteId: quoteItems.quoteId })
      .from(quoteItems)
      .where(and(eq(quoteItems.id, input.quoteItemId), newBusiness));
    if (!found) throw new AuthzError("NOT_FOUND");
    const [quote] = await tx
      .select({ id: quotes.id, customerId: quotes.customerId })
      .from(quotes)
      .where(eq(quotes.id, found.quoteId))
      .for("update");
    assertNoConflict(actor, quote!.customerId);
    const [item] = await tx
      .select()
      .from(quoteItems)
      .where(eq(quoteItems.id, input.quoteItemId))
      .for("update");
    if (!item) throw new AuthzError("NOT_FOUND");
    // quote_items has no version: the outcome is the state (decision 11)
    if (item.outcome !== "referred") return rejected(REFERRAL_DECIDED);
    // Cover the customer has since bought isn't decided (6.1c decision 21, 6.11b decision 18)
    const [held] = await tx
      .select({ held: sql<boolean>`not (${notHeldCover})` })
      .from(quoteItems)
      .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
      .where(eq(quoteItems.id, item.id));
    if (held?.held) return rejected(HELD_COVER_STAFF);

    if (
      input.decision === "decline" &&
      !REASON_CODES_BY_PRODUCT[item.product as "car" | "home" | "business"]?.includes(
        input.reasonCode,
      )
    ) {
      return rejected(CHOOSE_REASON, { reasonCode: CHOOSE_REASON });
    }

    if (input.decision === "approve") {
      const built = await itemRequest(tx, item.id);
      if (!built) throw new AuthzError("NOT_FOUND");
      const priced = priceQuote([
        { ...built.request, loadingPercent: input.loadingPercent, underwriterApproved: true },
      ]).items[0]!;
      if (priced.outcome !== "quoted") {
        throw new Error(`staffDecideReferral: ${item.id} priced ${priced.outcome} on approval`);
      }
      // The old price rows go (each copied to deleted_rows by 0002) and the re-run's come in
      await tx.update(quoteItems).set({ selectedOptionId: null }).where(eq(quoteItems.id, item.id));
      await tx.delete(quoteItemOptions).where(eq(quoteItemOptions.quoteItemId, item.id));
      await tx.delete(quoteItemFactors).where(eq(quoteItemFactors.quoteItemId, item.id));
      const options = await tx
        .insert(quoteItemOptions)
        .values(
          priced.options.map((o) => ({
            quoteItemId: item.id,
            coverLevel: o.coverLevel,
            coverMultiplier: o.coverMultiplier.toFixed(4),
            compulsoryExcessPence: o.compulsoryExcessPence,
            annualPremiumPence: o.annualPremiumPence,
            monthlyPremiumPence: o.monthlyPremiumPence,
          })),
        )
        .returning({ id: quoteItemOptions.id, coverLevel: quoteItemOptions.coverLevel });
      await tx.insert(quoteItemFactors).values(
        priced.factors.map((f) => ({
          quoteItemId: item.id,
          factor: f.factor,
          inputValue: f.inputValue,
          multiplier: f.multiplier.toFixed(4),
        })),
      );
      const selected = options.find((o) => o.coverLevel === priced.coverLevel)!;
      await tx
        .update(quoteItems)
        .set({
          outcome: "quoted",
          reasonCode: null,
          selectedOptionId: selected.id,
          // Cover can't start in the past; the age date stays the save day (decision 11)
          startDate: item.startDate < today ? today : item.startDate,
        })
        .where(eq(quoteItems.id, item.id));
    } else {
      await tx
        .update(quoteItems)
        .set({ outcome: "declined", reasonCode: input.reasonCode, selectedOptionId: null })
        .where(eq(quoteItems.id, item.id));
      await tx
        .update(quoteItemAddons)
        .set({ selected: false })
        .where(eq(quoteItemAddons.quoteItemId, item.id));
    }

    const totals = await retotal(tx, quote!.id, today);
    const validUntil = new Date(now.getTime() + VALID_DAYS * 86_400_000);
    const [saved] = await tx
      .update(quotes)
      .set({
        subtotalPence: totals.subtotalPence,
        bundleDiscountPence: totals.bundleDiscountPence,
        feesPence: totals.feesPence,
        iptPence: totals.iptPence,
        totalPence: totals.totalPence,
        status: totals.status,
        bundlePolicyId: totals.bundlePolicyId,
        // Any decision that leaves the quote buyable gives it a fresh 30 days: a bundle's last
        // decision can be a decline after the first approval's days ran out (final review)
        ...(totals.status === "priced" ? { validUntil } : {}),
      })
      .where(eq(quotes.id, quote!.id))
      .returning({ validUntil: quotes.validUntil });

    await tx.insert(underwritingDecisions).values({
      quoteItemId: item.id,
      outcome: input.decision === "approve" ? "quoted" : "declined",
      reasonCode: input.decision === "decline" ? input.reasonCode : null,
      loadingPercent: input.decision === "approve" ? input.loadingPercent : null,
      decidedBy: actor.userId,
      note: input.note ? input.note : null,
    });
    await audit(tx, {
      actor,
      action: input.decision === "approve" ? "referral.approved" : "referral.declined",
      entityId: item.id,
      changes:
        input.decision === "approve"
          ? { loadingPercent: input.loadingPercent, totalPence: totals.totalPence }
          : { reasonCode: input.reasonCode },
    });

    if (totals.status !== "referred") {
      await tellCustomer(tx, quote!.id, totals.totalPence, saved!.validUntil);
    }
    return {
      quoteItemId: item.id,
      outcome: input.decision === "approve" ? "quoted" : "declined",
      totalPence: input.decision === "approve" ? totals.totalPence : null,
    };
  },
);
