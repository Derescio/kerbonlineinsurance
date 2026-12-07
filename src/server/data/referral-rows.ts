import { and, asc, eq, sql } from "drizzle-orm";

import { todayIso } from "#/features/quote/schemas/dates";
import type { QuoteItemRequest } from "#/features/rating/price-quote";
import {
  businesses,
  drivers,
  properties,
  quoteItemAddons,
  quoteItemOptions,
  quoteItems,
  quotes,
  vehicles,
} from "#/server/db/schema";
import type { CoverLevel, Product } from "#/server/db/schema/values";
import type { Tx } from "#/server/db/tx";
import {
  businessInputsFromRows,
  carInputsFromPolicy,
  homeInputsFromPolicy,
  type BusinessRatingRows,
  type CommonRatingRows,
  type HomeRatingRows,
  type PolicyRatingRows,
} from "#/server/policy-changes/inputs";

import { getRatingTables } from "./reference";

// The rows behind a referral decision (6.11): an item's rating request rebuilt from its detail rows,
// shared with 6.3b's policy loader. Nothing here checks who is asking.

export type ItemRatingRows =
  | ({ product: "car" } & PolicyRatingRows)
  | ({ product: "home" } & HomeRatingRows)
  | ({ product: "business" } & BusinessRatingRows);

/**
 * A quote item's detail rows as it's rated: the car and its drivers (main first, then in the order
 * entered), the home, or the business. `postcode` is where a car is kept or a business is; a home
 * is rated at its own. Null when the rows are missing.
 */
export async function itemDetailRows(
  tx: Tx,
  quoteItemId: string,
  product: Product,
  common: CommonRatingRows & { postcode: string },
): Promise<ItemRatingRows | null> {
  const { postcode, ...rated } = common;
  if (product === "home") {
    const [home] = await tx
      .select()
      .from(properties)
      .where(eq(properties.quoteItemId, quoteItemId));
    if (!home) return null;
    return {
      ...rated,
      product: "home",
      property: {
        postcode: home.postcode,
        propertyType: home.propertyType,
        yearBuilt: home.yearBuilt,
        bedrooms: home.bedrooms,
        rebuildCostPence: home.rebuildCostPence,
        contentsValuePence: home.contentsValuePence,
        valuablesPence: home.valuablesPence,
        hasAlarm: home.hasAlarm,
        alarmType: home.alarmType,
        windowLocks: home.windowLocks,
        hasSmokeAlarm: home.hasSmokeAlarm,
        lockType: home.lockType,
        pastClaims: home.pastClaims,
        occupation: home.occupation,
      },
    };
  }
  if (product === "business") {
    const [business] = await tx
      .select()
      .from(businesses)
      .where(eq(businesses.quoteItemId, quoteItemId));
    if (!business) return null;
    return {
      ...rated,
      postcode,
      product: "business",
      business: {
        tradeClass: business.tradeClass,
        turnoverPence: business.turnoverPence,
        employees: business.employees,
      },
    };
  }
  const [vehicle] = await tx.select().from(vehicles).where(eq(vehicles.quoteItemId, quoteItemId));
  if (!vehicle) return null;
  const driverRows = await tx
    .select()
    .from(drivers)
    .where(eq(drivers.quoteItemId, quoteItemId))
    .orderBy(sql`${drivers.isMain} desc`, asc(drivers.createdAt), asc(drivers.id));
  return {
    ...rated,
    postcode,
    product: "car",
    vehicle: {
      catalogueVariantId: vehicle.catalogueVariantId,
      make: vehicle.make,
      model: vehicle.model,
      registration: vehicle.registration,
      year: vehicle.year,
      insuranceGroup: vehicle.insuranceGroup,
      fuelType: vehicle.fuelType,
      valuePence: vehicle.valuePence,
      annualMileage: vehicle.annualMileage,
      usage: vehicle.usage,
      overnightLocation: vehicle.overnightLocation,
    },
    drivers: driverRows.map((d) => ({
      id: d.id,
      isMain: d.isMain,
      dateOfBirth: d.dateOfBirth,
      occupation: d.occupation,
      licenceYears: d.licenceYears,
      noClaimsYears: d.noClaimsYears,
      pastClaims: d.pastClaims,
    })),
  };
}

/**
 * A saved item's rating request, rebuilt as of the London day it was saved (6.11, decision 11):
 * its own rating version, cover level, chosen add-ons and voluntary excess, and ages on that day,
 * so pricing it again gives the price it was saved with. Null for a missing item or one with no
 * cover level chosen.
 */
export async function itemRequest(
  tx: Tx,
  quoteItemId: string,
): Promise<{ request: QuoteItemRequest; savedOn: string } | null> {
  const [item] = await tx
    .select({
      product: quoteItems.product,
      ratingVersionId: quoteItems.ratingVersionId,
      voluntaryExcessPence: quoteItems.voluntaryExcessPence,
      createdAt: quoteItems.createdAt,
      coverLevel: quoteItemOptions.coverLevel,
      postcode: quotes.postcode,
    })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .innerJoin(
      quoteItemOptions,
      and(
        eq(quoteItemOptions.id, quoteItems.selectedOptionId),
        eq(quoteItemOptions.quoteItemId, quoteItems.id),
      ),
    )
    .where(eq(quoteItems.id, quoteItemId));
  if (!item) return null;

  const addons = await tx
    .select({ addon: quoteItemAddons.addon })
    .from(quoteItemAddons)
    .where(and(eq(quoteItemAddons.quoteItemId, quoteItemId), eq(quoteItemAddons.selected, true)))
    .orderBy(asc(quoteItemAddons.addon));
  const common = {
    coverLevel: item.coverLevel as CoverLevel,
    addons: addons.map((a) => a.addon),
    voluntaryExcessPence: item.voluntaryExcessPence ?? 0,
    postcode: item.postcode,
  };
  const rows = await itemDetailRows(tx, quoteItemId, item.product as Product, common);
  if (!rows) return null;

  const savedOn = todayIso(item.createdAt);
  const tables = await getRatingTables(tx, item.ratingVersionId);
  const base = { tables, coverLevel: common.coverLevel, addons: common.addons };
  let request: QuoteItemRequest;
  switch (rows.product) {
    case "car":
      request = { ...base, product: "car", inputs: carInputsFromPolicy(rows, savedOn).inputs };
      break;
    case "home":
      request = { ...base, product: "home", inputs: homeInputsFromPolicy(rows) };
      break;
    case "business":
      request = { ...base, product: "business", inputs: businessInputsFromRows(rows) };
      break;
  }
  return { request, savedOn };
}
