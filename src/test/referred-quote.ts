import { DIRECT } from "#/features/quote/acquisition";
import { eq } from "drizzle-orm";

import { priceQuote, type QuoteItemRequest } from "#/features/rating/price-quote";
import { businessInputs, carInputs, homeInputs } from "#/features/rating/test-tables";
import type { CoverLevel, Product } from "#/server/db/schema/values";
import { getActiveRatingTables } from "#/server/data/reference";
import type { SaveItem } from "#/server/data/quote-rows";
import { saveQuote } from "#/server/data/save-quote";
import { getDb } from "#/server/db/client";
import { quoteItems, quotes } from "#/server/db/schema";

import { makeCustomer } from "./factories";

// Referred quotes saved the real way (6.11): each risk priced on the active rating version and saved
// with saveQuote(), so its options, factors, detail rows and first decision are what a customer's
// would be. Car: insurance group 45 (car v1 refers at 45). Home: a £1.2m rebuild (refers at £1m).
// Business: £6m turnover (refers at £5m).

export const SAVED_AT = new Date("2026-12-01T09:12:00Z");
export const START_DATE = "2026-12-15";

type Referable = Extract<Product, "car" | "home" | "business">;

export interface ReferralRisk {
  product: Referable;
  /** Priced and saved as a referral unless false */
  referred?: boolean;
  coverLevel?: CoverLevel;
  /** The main driver's date of birth (car) */
  dateOfBirth?: string;
}

function request(risk: ReferralRisk): Omit<QuoteItemRequest, "tables"> {
  const referred = risk.referred ?? true;
  const coverLevel = risk.coverLevel ?? "comprehensive";
  switch (risk.product) {
    case "car":
      return {
        product: "car",
        inputs: carInputs({
          vehicle: {
            year: 2020,
            insuranceGroup: referred ? 45 : 14,
            fuelType: "petrol",
            valuePence: 2_000_000,
          },
          driver: {
            age: risk.dateOfBirth ? ageAt(risk.dateOfBirth) : 30,
            licenceYears: 10,
            occupation: "teacher",
            noClaimsYears: 5,
          },
        }),
        coverLevel,
        addons: [],
      };
    case "home":
      return {
        product: "home",
        inputs: homeInputs({ rebuildCostPence: referred ? 120_000_000 : 24_000_000 }),
        coverLevel,
        addons: [],
      };
    case "business":
      return {
        product: "business",
        inputs: businessInputs({ turnoverPence: referred ? 600_000_000 : 15_000_000 }),
        coverLevel,
        addons: [],
      };
  }
}

function ageAt(dateOfBirth: string): number {
  const [y, m, d] = dateOfBirth.split("-").map(Number) as [number, number, number];
  const at = SAVED_AT;
  let age = at.getUTCFullYear() - y;
  if (at.getUTCMonth() + 1 < m || (at.getUTCMonth() + 1 === m && at.getUTCDate() < d)) age--;
  return age;
}

function item(
  risk: ReferralRisk,
  priced: ReturnType<typeof priceQuote>["items"][number],
): SaveItem {
  const base = { startDate: START_DATE, voluntaryExcessPence: 0 };
  switch (risk.product) {
    case "car": {
      const i = priced.inputs as ReturnType<typeof carInputs>;
      return {
        ...base,
        details: {
          product: "car",
          vehicle: {
            make: "Porsche",
            model: "911",
            year: i.vehicle.year,
            variant: "Carrera 3.0",
            fuelType: i.vehicle.fuelType,
            doors: 2,
            insuranceGroup: i.vehicle.insuranceGroup,
            valuePence: i.vehicle.valuePence,
            catalogueVariantId: null,
            registration: "KR23 PZX",
            currentMileage: 12_000,
            annualMileage: i.annualMileage,
            usage: i.usage,
            overnightLocation: i.overnightLocation,
          },
          priorClaims: [],
          drivers: [
            {
              firstName: "Marcus",
              lastName: "Hale",
              dateOfBirth: risk.dateOfBirth ?? "1996-05-12",
              occupation: i.driver.occupation,
              licenceYears: i.driver.licenceYears,
              noClaimsYears: i.driver.noClaimsYears,
              pastClaims: 0,
            },
          ],
        },
      };
    }
    case "home": {
      const i = priced.inputs as ReturnType<typeof homeInputs>;
      return {
        ...base,
        details: {
          product: "home",
          property: {
            addressLine1: "4 Ridge Lane",
            town: "Guildford",
            postcode: "LS6 2AB",
            propertyType: i.propertyType,
            yearBuilt: i.yearBuilt,
            bedrooms: i.bedrooms,
            rebuildCostPence: i.rebuildCostPence,
            contentsValuePence: i.contentsValuePence,
            hasAlarm: i.hasAlarm,
            hasSmokeAlarm: i.hasSmokeAlarm,
            lockType: i.lockType,
            pastClaims: i.pastClaims,
            employmentStatus: "employed",
            occupation: i.occupation,
          },
          priorClaims: [],
        },
      };
    }
    case "business": {
      const i = priced.inputs as ReturnType<typeof businessInputs>;
      return {
        ...base,
        details: {
          product: "business",
          business: {
            tradeClass: i.tradeClass,
            turnoverPence: i.turnoverPence,
            employees: i.employees,
            coverSections: [],
          },
        },
      };
    }
  }
}

/** One quote holding the given risks (one per product), saved at SAVED_AT */
export async function savedQuote(
  risks: readonly ReferralRisk[],
  { customerId, now = SAVED_AT }: { customerId?: string; now?: Date } = {},
): Promise<{
  quoteId: string;
  reference: string;
  customerId: string;
  items: Map<Referable, string>;
}> {
  const owner = customerId ?? (await makeCustomer()).id;
  const priced = priceQuote(
    await Promise.all(
      risks.map(
        async (r) =>
          ({ ...request(r), tables: await getActiveRatingTables(r.product) }) as QuoteItemRequest,
      ),
    ),
  );
  for (const [n, r] of risks.entries()) {
    const want = (r.referred ?? true) ? "referred" : "quoted";
    if (priced.items[n]!.outcome !== want) {
      throw new Error(`savedQuote: ${r.product} priced ${priced.items[n]!.outcome}, not ${want}`);
    }
  }
  const saved = await saveQuote(getDb(), {
    acquisition: DIRECT,
    customerId: owner,
    postcode: "LS6 2AB",
    priced,
    items: risks.map((r, n) => item(r, priced.items[n]!)),
    now,
  });
  const rows = await getDb()
    .select({ id: quoteItems.id, product: quoteItems.product })
    .from(quoteItems)
    .where(eq(quoteItems.quoteId, saved.quoteId));
  return {
    quoteId: saved.quoteId,
    reference: saved.reference,
    customerId: owner,
    items: new Map(rows.map((r) => [r.product as Referable, r.id])),
  };
}

/** A single referred item, saved; returns its quote and item ids */
export async function savedReferral(
  risk: ReferralRisk,
  opts: { customerId?: string; now?: Date } = {},
) {
  const saved = await savedQuote([risk], opts);
  return { ...saved, itemId: saved.items.get(risk.product)! };
}

/** The saved quote row, for assertions */
export async function quoteRow(quoteId: string) {
  const [row] = await getDb().select().from(quotes).where(eq(quotes.id, quoteId));
  return row!;
}
