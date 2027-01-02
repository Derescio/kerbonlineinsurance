import { and, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import {
  ratingAddons,
  ratingFactors,
  ratingLookups,
  ratingParameters,
  ratingTiers,
  ratingVersions,
  vehicleCatalogue,
} from "#/server/db/schema";
import { expandCatalogue } from "#/server/reference/catalogue/expand";
import { CATALOGUE_SOURCES } from "#/server/reference/catalogue/index";
import type { MakeSource } from "#/server/reference/catalogue/types";
import { RATING_SOURCES } from "#/server/reference/rating/index";
import type { RatingSource } from "#/server/reference/rating/types";
import { getOwnerDb, truncateAll } from "#/test/db";

import {
  clearReferenceCaches,
  getActiveRatingVersion,
  getCatalogue,
  getRatingTables,
  ReferenceDataConflict,
  upsertReferenceData,
  versionInForce,
} from "./reference";

const owner = () => getOwnerDb();
const clone = <T>(value: T): T => structuredClone(value);
const sources = (rating = RATING_SOURCES, catalogue = CATALOGUE_SOURCES) => ({
  rating: clone(rating) as RatingSource[],
  catalogue: clone(catalogue) as MakeSource[],
});
const count = async (table: PgTable) =>
  (
    await owner()
      .select({ n: sql<number>`count(*)::int` })
      .from(table)
  )[0]!.n;

async function catalogueRows() {
  return owner()
    .select({
      id: vehicleCatalogue.id,
      make: vehicleCatalogue.make,
      model: vehicleCatalogue.model,
      year: vehicleCatalogue.year,
      variant: vehicleCatalogue.variant,
      insuranceGroup: vehicleCatalogue.insuranceGroup,
      isActive: vehicleCatalogue.isActive,
      updatedAt: vehicleCatalogue.updatedAt,
    })
    .from(vehicleCatalogue)
    .orderBy(vehicleCatalogue.id);
}

describe("reference data", () => {
  beforeEach(async () => {
    await truncateAll();
    clearReferenceCaches();
  });
  afterAll(closeDb);

  describe("upsertReferenceData", () => {
    it("inserts v1 of each product, home v2 as home's active version and the 2027 rates as scheduled, with every row", async () => {
      const result = await upsertReferenceData(owner(), sources(), { today: "2026-11-29" });

      expect(result.versions).toEqual([
        { product: "car", version: 1, action: "inserted" },
        { product: "home", version: 1, action: "inserted" },
        { product: "business", version: 1, action: "inserted" },
        { product: "home", version: 2, action: "inserted" },
        { product: "car", version: 2, action: "inserted" },
        { product: "home", version: 3, action: "inserted" },
      ]);
      const versions = await owner().select().from(ratingVersions);
      expect(versions).toHaveLength(RATING_SOURCES.length);
      const statuses = Object.fromEntries(
        versions.map((v) => [`${v.product} v${v.version}`, v.status]),
      );
      expect(statuses).toEqual({
        "car v1": "active",
        "car v2": "scheduled",
        "home v1": "retired",
        "home v2": "active",
        "home v3": "scheduled",
        "business v1": "active",
      });
      for (const version of versions) {
        expect(version.contentHash).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(await versionInForce(getDb(), "home", "2026-11-29")).toMatchObject({ version: 2 });
      const total = (pick: (s: RatingSource) => unknown[]) =>
        RATING_SOURCES.reduce((n, s) => n + pick(s).length, 0);
      expect(await count(ratingParameters)).toBe(
        RATING_SOURCES.reduce((n, s) => n + Object.keys(s.parameters).length, 0),
      );
      expect(await count(ratingTiers)).toBe(total((s) => s.tiers));
      expect(await count(ratingAddons)).toBe(total((s) => s.addons));
      expect(await count(ratingFactors)).toBe(total((s) => s.factors));
      expect(await count(ratingLookups)).toBe(total((s) => s.lookups));
      const expected = expandCatalogue(CATALOGUE_SOURCES).length;
      expect(await count(vehicleCatalogue)).toBe(expected);
      expect(result.catalogue).toEqual({ inserted: expected, updated: 0, deactivated: 0 });
    });

    it("changes nothing on a second run", async () => {
      await upsertReferenceData(owner(), sources());
      const before = await catalogueRows();
      const versionsBefore = await owner().select().from(ratingVersions).orderBy(ratingVersions.id);

      const result = await upsertReferenceData(owner(), sources());

      expect(result.catalogue).toEqual({ inserted: 0, updated: 0, deactivated: 0 });
      expect(result.versions.every((v) => v.action === "unchanged")).toBe(true);
      expect(await catalogueRows()).toEqual(before);
      expect(await owner().select().from(ratingVersions).orderBy(ratingVersions.id)).toEqual(
        versionsBefore,
      );
    });

    it("refuses an edited version and writes nothing", async () => {
      await upsertReferenceData(owner(), sources());
      const edited = sources();
      edited.rating[0]!.factors[0]!.multiplier = 2.5;
      const factorsBefore = await count(ratingFactors);

      await expect(upsertReferenceData(owner(), edited)).rejects.toThrow(
        new ReferenceDataConflict(
          "car v1 is already in the database with different tables; add v2 instead",
        ),
      );
      expect(await count(ratingFactors)).toBe(factorsBefore);
    });

    it("validates every source before writing", async () => {
      const broken = sources();
      broken.rating[2]!.tiers.pop();

      await expect(upsertReferenceData(owner(), broken)).rejects.toThrow(
        /business v1: tiers: expected essential, comprehensive, plus/,
      );
      expect(await count(ratingVersions)).toBe(0);
      expect(await count(vehicleCatalogue)).toBe(0);
    });

    it("updates a corrected catalogue row in place", async () => {
      await upsertReferenceData(owner(), sources());
      const [before] = await owner()
        .select()
        .from(vehicleCatalogue)
        .where(
          and(eq(vehicleCatalogue.model, "Fiesta"), eq(vehicleCatalogue.variant, "1.1 Zetec 5dr")),
        )
        .limit(1);
      const corrected = sources();
      const fiesta = corrected.catalogue[0]!.generations[1]!;
      fiesta.variants.find((v) => v.name === "1.1 Zetec 5dr")!.insuranceGroup = 4;

      const result = await upsertReferenceData(owner(), corrected);

      // The 1.1 Zetec was sold in 6 model years (2018–2023)
      expect(result.catalogue).toEqual({ inserted: 0, updated: 6, deactivated: 0 });
      const [after] = await owner()
        .select()
        .from(vehicleCatalogue)
        .where(eq(vehicleCatalogue.id, before!.id));
      expect(after!.insuranceGroup).toBe(4);
      expect(after!.updatedAt.getTime()).toBeGreaterThan(before!.updatedAt.getTime());
    });

    it("deactivates a variant removed from the source, keeping its id", async () => {
      await upsertReferenceData(owner(), sources());
      const trimmed = sources();
      const fiesta = trimmed.catalogue[0]!.generations[1]!;
      fiesta.variants = fiesta.variants.filter((v) => v.name !== "ST-3 3dr");

      const result = await upsertReferenceData(owner(), trimmed);

      expect(result.catalogue).toEqual({ inserted: 0, updated: 0, deactivated: 6 });
      const st3 = await owner()
        .select()
        .from(vehicleCatalogue)
        .where(eq(vehicleCatalogue.variant, "ST-3 3dr"));
      expect(st3).toHaveLength(6);
      expect(st3.every((row) => !row.isActive)).toBe(true);
      expect((await getCatalogue(getDb())).some((row) => row.variant === "ST-3 3dr")).toBe(false);

      // Back in the source, the same rows come back to life
      const restored = await upsertReferenceData(owner(), sources());
      expect(restored.catalogue).toEqual({ inserted: 0, updated: 6, deactivated: 0 });
    });

    it("a new version in force on the day retires the ones before it", async () => {
      await upsertReferenceData(owner(), sources(), { today: "2026-11-29" });
      const v3 = { ...clone(RATING_SOURCES[0]!), version: 3, effectiveFrom: "2027-06-01" };

      const result = await upsertReferenceData(owner(), sources([...RATING_SOURCES, v3]), {
        today: "2027-06-01",
      });

      expect(result.versions).toContainEqual({ product: "car", version: 3, action: "inserted" });
      const car = await owner()
        .select()
        .from(ratingVersions)
        .where(eq(ratingVersions.product, "car"))
        .orderBy(ratingVersions.version);
      expect(car.map((v) => [v.version, v.status, v.effectiveTo])).toEqual([
        [1, "retired", "2027-01-01"],
        [2, "retired", "2027-06-01"],
        [3, "active", null],
      ]);
    });

    describe("by date (6.3e, decision 15)", () => {
      const carVersions = async () =>
        (
          await owner()
            .select()
            .from(ratingVersions)
            .where(eq(ratingVersions.product, "car"))
            .orderBy(ratingVersions.version)
        ).map((v) => [v.version, v.status, v.effectiveTo]);

      it("upserting car v2 effective 2027-01-01 on 2026-11-29 leaves v1 active and v2 scheduled", async () => {
        await upsertReferenceData(owner(), sources(), { today: "2026-11-29" });
        expect(await carVersions()).toEqual([
          [1, "active", "2027-01-01"],
          [2, "scheduled", null],
        ]);
      });

      it("a later run on 2027-01-01 makes v2 active and v1 retired", async () => {
        await upsertReferenceData(owner(), sources(), { today: "2026-11-29" });
        await upsertReferenceData(owner(), sources(), { today: "2027-01-01" });
        expect(await carVersions()).toEqual([
          [1, "retired", "2027-01-01"],
          [2, "active", null],
        ]);
      });

      it("versionInForce picks by date, whatever the statuses say", async () => {
        await upsertReferenceData(owner(), sources(), { today: "2026-11-29" });
        expect(await versionInForce(getDb(), "car", "2026-12-31")).toMatchObject({ version: 1 });
        expect(await versionInForce(getDb(), "car", "2027-01-01")).toMatchObject({
          version: 2,
          priceChangeReason: "repair costs have risen",
        });
        expect(await versionInForce(getDb(), "home", "2027-01-01")).toMatchObject({
          version: 3,
          priceChangeReason: "rebuilding costs have risen",
        });
        expect(await versionInForce(getDb(), "car", "2026-10-01")).toBeNull();
      });

      it("2027's car base rate is 6% up and home's rates 4% up, the rest unchanged", () => {
        const car = RATING_SOURCES.find((s) => s.product === "car" && s.version === 2)!;
        const carV1 = RATING_SOURCES.find((s) => s.product === "car" && s.version === 1)!;
        expect(car.parameters.base_rate_pence).toBe(48_760);
        expect({ ...car.parameters, base_rate_pence: 0 }).toEqual({
          ...carV1.parameters,
          base_rate_pence: 0,
        });
        const home = RATING_SOURCES.find((s) => s.product === "home" && s.version === 3)!;
        expect(home.parameters.buildings_rate_pence).toBe(78);
        expect(home.parameters.contents_rate_pence).toBe(197.6);
        expect(car.effectiveFrom).toBe("2027-01-01");
        expect(home.effectiveFrom).toBe("2027-01-01");
      });
    });

    it("survives two runs at once", async () => {
      await Promise.all([
        upsertReferenceData(owner(), sources()),
        upsertReferenceData(owner(), sources()),
      ]);
      expect(await count(ratingVersions)).toBe(RATING_SOURCES.length);
      expect(await count(vehicleCatalogue)).toBe(expandCatalogue(CATALOGUE_SOURCES).length);
    });

    // Final review: withTx's 10s statement_timeout used to cancel the wait before the 60s lock
    // timeout could apply, so a slow first deploy failed the second
    it("waits longer than 10s for another deploy's lock", { timeout: 30_000 }, async () => {
      const holder = await owner().$client.connect();
      try {
        await holder.query("begin");
        await holder.query("select pg_advisory_xact_lock(hashtext('kerb:reference-data'))");
        const run = upsertReferenceData(owner(), sources());
        await new Promise((resolve) => setTimeout(resolve, 11_000));
        await holder.query("commit");
        await expect(run).resolves.toMatchObject({ catalogue: { deactivated: 0 } });
      } finally {
        await holder.query("rollback").catch(() => undefined);
        holder.release();
      }
    });

    // Final review: a conflict found per version used to leave the catalogue and earlier products
    // committed
    it("refuses an edited version before writing anything else", async () => {
      await upsertReferenceData(owner(), sources());
      const before = await catalogueRows();
      const next = sources();
      next.catalogue[0]!.generations[1]!.variants[0]!.insuranceGroup = 4;
      next.rating[1]!.factors[0]!.multiplier = 9;
      const v3 = { ...clone(RATING_SOURCES[0]!), version: 3, effectiveFrom: "2027-06-01" };
      next.rating.push(v3);

      await expect(upsertReferenceData(owner(), next)).rejects.toThrow(ReferenceDataConflict);
      expect(await catalogueRows()).toEqual(before);
      expect(await count(ratingVersions)).toBe(RATING_SOURCES.length);
    });

    it("refuses a new version that doesn't start after the latest one, writing nothing", async () => {
      await upsertReferenceData(owner(), sources());
      // After the active v1 but before the scheduled v2 (6.3e)
      const v3 = { ...clone(RATING_SOURCES[0]!), version: 3, effectiveFrom: "2026-12-01" };

      // Listed with v1 and v2, the sources themselves are out of order
      await expect(upsertReferenceData(owner(), sources([...RATING_SOURCES, v3]))).rejects.toThrow(
        "car v3: effectiveFrom 2026-12-01 must be after v2's 2027-01-01",
      );
      // Listed alone, it's checked against the latest deployed version, scheduled ones included
      await expect(upsertReferenceData(owner(), sources([v3]))).rejects.toThrow(
        "car v3: effectiveFrom 2026-12-01 must be after the deployed v2's 2027-01-01",
      );
      expect(await count(ratingVersions)).toBe(RATING_SOURCES.length);
    });

    it("refuses the same version listed twice", async () => {
      await expect(
        upsertReferenceData(owner(), sources([...RATING_SOURCES, RATING_SOURCES[0]!])),
      ).rejects.toThrow("car v1 is listed twice");
      expect(await count(ratingVersions)).toBe(0);
    });
  });

  describe("readers", () => {
    // Rating v2 takes effect on 1 Jan 2027, and these expect v1 in force: pin a day it is
    beforeAll(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    });
    afterAll(() => vi.useRealTimers());
    it("memoises rating tables per version", async () => {
      await upsertReferenceData(owner(), sources());
      const active = await getActiveRatingVersion(getDb(), "car");

      const first = await getRatingTables(getDb(), active!.id);
      expect(await getRatingTables(getDb(), active!.id)).toBe(first);
      expect(first.parameters.base_rate_pence).toBe(46_000);
      expect(
        first.factors.find((f) => f.factor === "insurance_group" && f.band === "50"),
      ).toMatchObject({ rangeFrom: 50, rangeTo: null, multiplier: 2.1418 });
      expect(Object.isFrozen(first.factors[0])).toBe(true);
      expect(Object.isFrozen(first.factors)).toBe(true);

      await owner().delete(ratingFactors).where(eq(ratingFactors.ratingVersionId, active!.id));
      expect(await getRatingTables(getDb(), active!.id)).toBe(first);

      // Reloaded with no factors, the version fails its check (5.4, spec decision 9)
      clearReferenceCaches();
      await expect(getRatingTables(getDb(), active!.id)).rejects.toThrow("failed its check");
    });

    describe("the check on load (5.4)", () => {
      async function loadedAfter(change: (id: string) => Promise<unknown>) {
        await upsertReferenceData(owner(), sources());
        const active = await getActiveRatingVersion(getDb(), "car");
        await change(active!.id);
        return getRatingTables(getDb(), active!.id);
      }

      it("loads every v1", async () => {
        await upsertReferenceData(owner(), sources());
        for (const product of ["car", "home", "business"] as const) {
          const active = await getActiveRatingVersion(getDb(), product);
          await expect(getRatingTables(getDb(), active!.id)).resolves.toBeDefined();
        }
      });

      it("refuses a version missing a parameter", async () => {
        await expect(
          loadedAfter((id) =>
            owner()
              .delete(ratingParameters)
              .where(
                and(
                  eq(ratingParameters.ratingVersionId, id),
                  eq(ratingParameters.name, "base_rate_pence"),
                ),
              ),
          ),
        ).rejects.toThrow("missing parameter base_rate_pence");
      });

      it("refuses a factor the formulas don't read", async () => {
        await expect(
          loadedAfter((id) =>
            owner().insert(ratingFactors).values({
              ratingVersionId: id,
              factor: "star_sign",
              band: "leo",
              multiplier: "1.1000",
            }),
          ),
        ).rejects.toThrow("unknown factor star_sign");
      });

      it("refuses a version missing a factor the formulas read", async () => {
        await expect(
          loadedAfter((id) =>
            owner()
              .delete(ratingFactors)
              .where(and(eq(ratingFactors.ratingVersionId, id), eq(ratingFactors.factor, "usage"))),
          ),
        ).rejects.toThrow("missing factor usage");
      });

      it("refuses a gap between range bands", async () => {
        await expect(
          loadedAfter((id) =>
            owner()
              .delete(ratingFactors)
              .where(
                and(
                  eq(ratingFactors.ratingVersionId, id),
                  eq(ratingFactors.factor, "insurance_group"),
                  eq(ratingFactors.band, "20"),
                ),
              ),
          ),
        ).rejects.toThrow("insurance_group: gap after 19");
      });

      it("refuses an unknown version id", async () => {
        await expect(
          getRatingTables(getDb(), "00000000-0000-7000-8000-000000000000"),
        ).rejects.toThrow("not found");
      });

      it("drops a failed load from the memo, so a fixed version loads next time", async () => {
        await upsertReferenceData(owner(), sources());
        const active = await getActiveRatingVersion(getDb(), "car");
        const [row] = await owner()
          .delete(ratingParameters)
          .where(
            and(
              eq(ratingParameters.ratingVersionId, active!.id),
              eq(ratingParameters.name, "base_rate_pence"),
            ),
          )
          .returning();
        await expect(getRatingTables(getDb(), active!.id)).rejects.toThrow();
        const { id: _id, ...restored } = row!;
        await owner().insert(ratingParameters).values(restored);
        await expect(getRatingTables(getDb(), active!.id)).resolves.toBeDefined();
      });
    });

    it("returns the active version", async () => {
      expect(await getActiveRatingVersion(getDb(), "car")).toBeNull();
      await upsertReferenceData(owner(), sources());
      expect(await getActiveRatingVersion(getDb(), "car")).toMatchObject({ version: 1 });
    });

    it("loads the catalogue once per instance", async () => {
      await upsertReferenceData(owner(), sources());
      const first = await getCatalogue(getDb());
      expect(first.length).toBe(expandCatalogue(CATALOGUE_SOURCES).length);

      await owner().update(vehicleCatalogue).set({ isActive: false });
      expect(await getCatalogue(getDb())).toBe(first);
    });
  });
});
