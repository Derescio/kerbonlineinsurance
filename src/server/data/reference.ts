import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";

import { todayIso } from "#/features/quote/schemas/dates";
import { getDb, type Db } from "#/server/db/client";
import {
  ratingAddons,
  ratingFactors,
  ratingLookups,
  ratingParameters,
  ratingTiers,
  ratingVersions,
  vehicleCatalogue,
} from "#/server/db/schema";
import type { Product } from "#/server/db/schema/values";
import { type Tx, withTx } from "#/server/db/tx";
import { CatalogueError, expandCatalogue } from "#/server/reference/catalogue/expand";
import { CATALOGUE_SOURCES } from "#/server/reference/catalogue/index";
import type { CatalogueRow, MakeSource } from "#/server/reference/catalogue/types";
import { contentHash } from "#/server/reference/rating/hash";
import { RATING_SOURCES } from "#/server/reference/rating/index";
import { ratingSourceSchema, type RatingSource } from "#/server/reference/rating/types";
import { formulaProblems, validateRatingSource } from "#/server/reference/rating/validate";

// Reference data (4.8, plan/phases/04-data-auth/08-reference-data.md). The deploy writes it as the
// owner with upsertReferenceData (kerb_app can't, call 18); the app reads it through the memoised
// readers below. Not protected reads: the catalogue and rates are the same for everyone, so this
// module is outside the permission suite, like account.ts.

export class ReferenceDataConflict extends Error {
  override name = "ReferenceDataConflict";
}

export class ReferenceDataInvalid extends Error {
  override name = "ReferenceDataInvalid";
}

export interface UpsertResult {
  catalogue: { inserted: number; updated: number; deactivated: number };
  versions: { product: Product; version: number; action: "inserted" | "unchanged" }[];
}

interface Sources {
  rating: readonly RatingSource[];
  catalogue: readonly MakeSource[];
}

// One deploy at a time per database: a quick redeploy waits for the first, then finds nothing to
// do. withTx's limits are for requests; a deploy can wait longer (local to this transaction). Both
// limits: withTx's 10s statement_timeout would otherwise cancel the wait before lock_timeout applies.
async function lock(tx: Tx) {
  await tx.execute(
    sql`select set_config('statement_timeout', '60s', true), set_config('lock_timeout', '60s', true)`,
  );
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('kerb:reference-data'))`);
}

const BATCH = 500;

function validate(sources: Sources): CatalogueRow[] {
  const problems: string[] = [];
  for (const source of sources.rating) {
    const name = `${source.product} v${source.version}`;
    const parsed = ratingSourceSchema.safeParse(source);
    if (!parsed.success) {
      problems.push(...parsed.error.issues.map((i) => `${name}: ${i.path.join(".")} ${i.message}`));
      continue;
    }
    problems.push(
      ...[...validateRatingSource(parsed.data), ...formulaProblems(parsed.data)].map(
        (problem) => `${name}: ${problem}`,
      ),
    );
  }
  let rows: CatalogueRow[] = [];
  try {
    rows = expandCatalogue(sources.catalogue);
  } catch (error) {
    if (!(error instanceof CatalogueError)) throw error;
    problems.push(`catalogue: ${error.message}`);
  }
  // Across sources: each version once, and a product's versions start in order
  const seen = new Set<string>();
  for (const source of sources.rating) {
    const name = `${source.product} v${source.version}`;
    if (seen.has(name)) problems.push(`${name} is listed twice`);
    seen.add(name);
  }
  const previous = new Map<string, RatingSource>();
  for (const next of byVersion(sources.rating)) {
    const prev = previous.get(next.product);
    if (prev && prev.version !== next.version && next.effectiveFrom <= prev.effectiveFrom) {
      problems.push(
        `${next.product} v${next.version}: effectiveFrom ${next.effectiveFrom} must be after v${prev.version}'s ${prev.effectiveFrom}`,
      );
    }
    previous.set(next.product, next);
  }
  invalidIf(problems);
  return rows;
}

function invalidIf(problems: string[]) {
  if (problems.length > 0) {
    throw new ReferenceDataInvalid(`Reference data is invalid:\n- ${problems.join("\n- ")}`);
  }
}

// Stable, so products keep their listed order within a version
const byVersion = (rating: readonly RatingSource[]) =>
  [...rating].sort((a, b) => a.version - b.version);

// Before any write: a version already deployed must hash the same (call 9), and a new one must
// start after the active one. upsertVersion checks again under the lock, as a backstop.
async function preflight(db: Db, rating: readonly RatingSource[]) {
  const existing = await db
    .select({
      product: ratingVersions.product,
      version: ratingVersions.version,
      status: ratingVersions.status,
      contentHash: ratingVersions.contentHash,
      effectiveFrom: ratingVersions.effectiveFrom,
    })
    .from(ratingVersions);
  const problems: string[] = [];
  for (const source of rating) {
    const name = `${source.product} v${source.version}`;
    const same = existing.find((v) => v.product === source.product && v.version === source.version);
    if (same) {
      if (same.contentHash !== contentHash(source)) {
        throw new ReferenceDataConflict(
          `${name} is already in the database with different tables; add v${source.version + 1} instead`,
        );
      }
      continue;
    }
    // After the product's latest published version, scheduled ones included (6.3e)
    const latest = existing
      .filter((v) => v.product === source.product && v.status !== "draft")
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    if (latest && source.effectiveFrom <= latest.effectiveFrom) {
      problems.push(
        `${name}: effectiveFrom ${source.effectiveFrom} must be after the deployed v${latest.version}'s ${latest.effectiveFrom}`,
      );
    }
  }
  invalidIf(problems);
}

async function upsertCatalogue(db: Db, rows: CatalogueRow[]): Promise<UpsertResult["catalogue"]> {
  return withTx(db, async (tx) => {
    await lock(tx);
    let inserted = 0;
    let updated = 0;
    const t = vehicleCatalogue;
    for (let i = 0; i < rows.length; i += BATCH) {
      const written = await tx
        .insert(t)
        .values(rows.slice(i, i + BATCH))
        .onConflictDoUpdate({
          target: [t.make, t.model, t.year, t.variant],
          set: {
            bodyStyle: sql`excluded.body_style`,
            fuelType: sql`excluded.fuel_type`,
            transmission: sql`excluded.transmission`,
            doors: sql`excluded.doors`,
            engineCc: sql`excluded.engine_cc`,
            powerBhp: sql`excluded.power_bhp`,
            insuranceGroup: sql`excluded.insurance_group`,
            valuePence: sql`excluded.value_pence`,
            isActive: true,
          },
          // Only rows that differ, so an unchanged catalogue keeps its updated_at
          setWhere: sql`(${t.bodyStyle}, ${t.fuelType}, ${t.transmission}, ${t.doors}, ${t.engineCc},
            ${t.powerBhp}, ${t.insuranceGroup}, ${t.valuePence}, ${t.isActive})
            is distinct from (excluded.body_style, excluded.fuel_type, excluded.transmission,
            excluded.doors, excluded.engine_cc, excluded.power_bhp, excluded.insurance_group,
            excluded.value_pence, true)`,
        })
        .returning({ inserted: sql<boolean>`(xmax = 0)` });
      for (const row of written) {
        if (row.inserted) inserted++;
        else updated++;
      }
    }

    // A variant dropped from the source is kept, inactive, so vehicles that point at it still join
    const keep = new Set(
      rows.map((r) => `${r.make}\u0000${r.model}\u0000${r.year}\u0000${r.variant}`),
    );
    const active = await tx
      .select({ id: t.id, make: t.make, model: t.model, year: t.year, variant: t.variant })
      .from(t)
      .where(eq(t.isActive, true));
    const gone = active
      .filter((r) => !keep.has(`${r.make}\u0000${r.model}\u0000${r.year}\u0000${r.variant}`))
      .map((r) => r.id);
    for (let i = 0; i < gone.length; i += BATCH) {
      await tx
        .update(t)
        .set({ isActive: false })
        .where(inArray(t.id, gone.slice(i, i + BATCH)));
    }
    return { inserted, updated, deactivated: gone.length };
  });
}

const four = (value: number) => value.toFixed(4);

async function upsertVersion(
  db: Db,
  source: RatingSource,
): Promise<UpsertResult["versions"][number]> {
  const { product, version } = source;
  const hash = contentHash(source);
  return withTx(db, async (tx) => {
    await lock(tx);
    const [existing] = await tx
      .select({ contentHash: ratingVersions.contentHash })
      .from(ratingVersions)
      .where(and(eq(ratingVersions.product, product), eq(ratingVersions.version, version)));
    if (existing) {
      if (existing.contentHash === hash) return { product, version, action: "unchanged" };
      throw new ReferenceDataConflict(
        `${product} v${version} is already in the database with different tables; add v${version + 1} instead`,
      );
    }

    // Written as scheduled; syncRatingStatuses then sets every version's status and end from the
    // date, so a version takes over on its effective date (6.3e, decision 15)
    const [row] = await tx
      .insert(ratingVersions)
      .values({
        product,
        version,
        status: "scheduled",
        effectiveFrom: source.effectiveFrom,
        notes: source.notes,
        priceChangeReason: source.priceChangeReason ?? null,
        contentHash: hash,
      })
      .returning({ id: ratingVersions.id });
    const ratingVersionId = row!.id;

    await tx.insert(ratingParameters).values(
      Object.entries(source.parameters).map(([name, value]) => ({
        ratingVersionId,
        name,
        value: four(value),
      })),
    );
    await tx.insert(ratingTiers).values(
      source.tiers.map((tier) => ({
        ratingVersionId,
        ...tier,
        multiplier: four(tier.multiplier),
      })),
    );
    if (source.addons.length > 0) {
      await tx.insert(ratingAddons).values(source.addons.map((a) => ({ ratingVersionId, ...a })));
    }
    for (let i = 0; i < source.factors.length; i += BATCH) {
      await tx
        .insert(ratingFactors)
        .values(
          source.factors
            .slice(i, i + BATCH)
            .map((f) => ({ ratingVersionId, ...f, multiplier: four(f.multiplier) })),
        );
    }
    for (let i = 0; i < source.lookups.length; i += BATCH) {
      await tx
        .insert(ratingLookups)
        .values(source.lookups.slice(i, i + BATCH).map((l) => ({ ratingVersionId, ...l })));
    }
    return { product, version, action: "inserted" };
  });
}

/**
 * Writes the catalogue and every rating version, as the owner. Every source is validated before
 * the first write; a version already in the database is left alone if its hash matches and refused
 * if it doesn't (call 9). Safe to run any number of times, and from two deploys at once.
 */
export async function upsertReferenceData(
  db: Db,
  sources: Sources = { rating: RATING_SOURCES, catalogue: CATALOGUE_SOURCES },
  { today = todayIso() }: { today?: string } = {},
): Promise<UpsertResult> {
  const rows = validate(sources);
  await preflight(db, sources.rating);
  const catalogue = await upsertCatalogue(db, rows);
  const versions: UpsertResult["versions"] = [];
  // In version order, so a v2 listed before v1 can't end up the retired one
  for (const source of byVersion(sources.rating)) versions.push(await upsertVersion(db, source));
  await withTx(db, async (tx) => {
    await lock(tx);
    await syncRatingStatuses(tx, today);
  });
  return { catalogue, versions };
}

/**
 * Every published (non-draft) version's end and status from the date (6.3e, decision 15): each
 * ends where the next one of its product starts; the one in force `today` is active, earlier ones
 * retired, later ones scheduled. The deploy runs it on every build, so on the day a scheduled
 * version starts, the next deploy makes it active. Pricing doesn't wait for that: it picks by date
 * (versionInForce). Two statements, so the one-active index never sees two at once.
 */
export async function syncRatingStatuses(tx: Tx, today: string): Promise<void> {
  const published = await tx
    .select({
      id: ratingVersions.id,
      product: ratingVersions.product,
      effectiveFrom: ratingVersions.effectiveFrom,
      status: ratingVersions.status,
      effectiveTo: ratingVersions.effectiveTo,
    })
    .from(ratingVersions)
    .where(ne(ratingVersions.status, "draft"))
    .orderBy(asc(ratingVersions.product), asc(ratingVersions.effectiveFrom));
  const plan = published.map((v, i) => {
    const next = published[i + 1];
    const effectiveTo = next && next.product === v.product ? next.effectiveFrom : null;
    const status =
      v.effectiveFrom > today
        ? ("scheduled" as const)
        : effectiveTo !== null && effectiveTo <= today
          ? ("retired" as const)
          : ("active" as const);
    return {
      id: v.id,
      effectiveTo,
      status,
      same: v.status === status && v.effectiveTo === effectiveTo,
    };
  });
  // Only what changed, so a second run leaves every row (and its updated_at) alone
  for (const v of plan.filter((p) => !p.same && p.status !== "active")) {
    await tx
      .update(ratingVersions)
      .set({ status: v.status, effectiveTo: v.effectiveTo })
      .where(eq(ratingVersions.id, v.id));
  }
  for (const v of plan.filter((p) => !p.same && p.status === "active")) {
    await tx
      .update(ratingVersions)
      .set({ status: v.status, effectiveTo: v.effectiveTo })
      .where(eq(ratingVersions.id, v.id));
  }
}

// --- Readers -------------------------------------------------------------------------------------
// Memoised in module scope (call 19). A rating version never changes, so its cache can't go stale;
// the catalogue only changes in a deploy, and a deploy starts new function instances. Everything
// returned is frozen: a caller that changed it would change every later quote in this instance.

export type CatalogueRecord = Readonly<CatalogueRow & { id: string }>;
export type RatingTables = Readonly<
  Omit<RatingSource, "notes"> & { id: string; parameters: Readonly<Record<string, number>> }
>;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

let catalogueCache: Promise<readonly CatalogueRecord[]> | undefined;
const tablesCache = new Map<string, Promise<RatingTables>>();

/** Clears the memos. Tests only: in the app, a new deploy is a new instance. */
export function clearReferenceCaches(): void {
  catalogueCache = undefined;
  tablesCache.clear();
}

/** Every active catalogue row, ordered for the picker (make → model → year → variant). */
export function getCatalogue(db: Db = getDb()): Promise<readonly CatalogueRecord[]> {
  if (!catalogueCache) {
    const t = vehicleCatalogue;
    catalogueCache = db
      .select({
        id: t.id,
        make: t.make,
        model: t.model,
        year: t.year,
        variant: t.variant,
        bodyStyle: t.bodyStyle,
        fuelType: t.fuelType,
        transmission: t.transmission,
        doors: t.doors,
        engineCc: t.engineCc,
        powerBhp: t.powerBhp,
        insuranceGroup: t.insuranceGroup,
        valuePence: t.valuePence,
      })
      .from(t)
      .where(eq(t.isActive, true))
      .orderBy(asc(t.make), asc(t.model), asc(t.year), asc(t.variant))
      .then((rows) => deepFreeze(rows as CatalogueRecord[]));
    catalogueCache.catch(() => {
      catalogueCache = undefined;
    });
  }
  return catalogueCache;
}

async function loadRatingTables(db: Db | Tx, id: string): Promise<RatingTables> {
  const [version] = await db.select().from(ratingVersions).where(eq(ratingVersions.id, id));
  if (!version) throw new Error(`Rating version ${id} not found`);
  const [parameters, tiers, addons, factors, lookups] = await Promise.all([
    db.select().from(ratingParameters).where(eq(ratingParameters.ratingVersionId, id)),
    db.select().from(ratingTiers).where(eq(ratingTiers.ratingVersionId, id)),
    db.select().from(ratingAddons).where(eq(ratingAddons.ratingVersionId, id)),
    db.select().from(ratingFactors).where(eq(ratingFactors.ratingVersionId, id)),
    db.select().from(ratingLookups).where(eq(ratingLookups.ratingVersionId, id)),
  ]);
  const tables = {
    id: version.id,
    product: version.product as Product,
    version: version.version,
    effectiveFrom: version.effectiveFrom,
    parameters: Object.fromEntries(parameters.map((p) => [p.name, Number(p.value)])),
    tiers: tiers.map((t) => ({
      coverLevel: t.coverLevel as RatingSource["tiers"][number]["coverLevel"],
      multiplier: Number(t.multiplier),
      compulsoryExcessPence: t.compulsoryExcessPence,
    })),
    addons: addons.map((a) => ({
      addon: a.addon,
      annualPricePence: a.annualPricePence,
      factors: a.factors,
      availableToGroups: a.availableToGroups,
    })),
    factors: factors.map((f) => ({
      factor: f.factor,
      band: f.band,
      rangeFrom: f.rangeFrom,
      rangeTo: f.rangeTo,
      multiplier: Number(f.multiplier),
    })),
    lookups: lookups.map((l) => ({
      lookup: l.lookup as RatingSource["lookups"][number]["lookup"],
      factor: l.factor,
      key: l.key,
      label: l.label,
      group: l.group,
      band: l.band,
    })),
  };
  // Checked again as read (5.4, spec decision 9): a version that fails is never priced from
  const problems = [
    ...validateRatingSource({ ...tables, notes: "loaded" }),
    ...formulaProblems(tables),
  ];
  if (problems.length > 0) {
    throw new Error(`Rating version ${id} failed its check: ${problems.join("; ")}`);
  }
  return deepFreeze(tables);
}

/**
 * One rating version's tables, loaded once per instance (5.4 prices from these). Given a Tx (5.6:
 * paying), the first load runs in it rather than on a second pooled connection.
 */
export function getRatingTables(db: Db | Tx, ratingVersionId: string): Promise<RatingTables> {
  let tables = tablesCache.get(ratingVersionId);
  if (!tables) {
    tables = loadRatingTables(db, ratingVersionId);
    tablesCache.set(ratingVersionId, tables);
    tables.catch(() => tablesCache.delete(ratingVersionId));
  }
  return tables;
}

export interface VersionInForce {
  id: string;
  version: number;
  priceChangeReason: string | null;
}

/**
 * The product's published version in force on `onDay` (6.3e, decision 15): the latest whose
 * effective_from is on or before the day and whose effective_to, if any, is after it. By date, not
 * status, so a scheduled 2027 version prices a renewal starting in 2027, and new quotes move to it
 * on its day even before a deploy re-syncs the statuses. Not cached.
 */
export async function versionInForce(
  db: Db | Tx,
  product: Product,
  onDay: string,
): Promise<VersionInForce | null> {
  const [row] = await db
    .select({
      id: ratingVersions.id,
      version: ratingVersions.version,
      priceChangeReason: ratingVersions.priceChangeReason,
    })
    .from(ratingVersions)
    .where(
      and(
        eq(ratingVersions.product, product),
        ne(ratingVersions.status, "draft"),
        lte(ratingVersions.effectiveFrom, onDay),
        or(isNull(ratingVersions.effectiveTo), gt(ratingVersions.effectiveTo, onDay)),
      ),
    )
    .orderBy(desc(ratingVersions.effectiveFrom))
    .limit(1);
  return row ?? null;
}

/** The product's version in force today (London), or null. Not cached. */
export async function getActiveRatingVersion(
  db: Db | Tx,
  product: Product,
): Promise<VersionInForce | null> {
  return versionInForce(db, product, todayIso());
}

/**
 * The active car version's occupations as key and label, A to Z by label (5.3, call 11): the
 * driver steps' dropdown. The band is pricing, so it stays on the server. Throws when no car
 * version is active. The tables are memoised per version; the active-version lookup is not.
 */
/** The product's active version's tables (5.4 prices from these). Throws when none is active. */
export async function getActiveRatingTables(
  product: Product,
  db: Db = getDb(),
): Promise<RatingTables> {
  const active = await getActiveRatingVersion(db, product);
  if (!active) throw new Error(`No active ${product} rating version`);
  return getRatingTables(db, active.id);
}

export async function getActiveOccupations(
  db: Db = getDb(),
): Promise<readonly { key: string; label: string }[]> {
  const tables = await getActiveRatingTables("car", db);
  return tables.lookups
    .filter((l) => l.lookup === "occupation")
    .map(({ key, label }) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "en-GB"));
}
