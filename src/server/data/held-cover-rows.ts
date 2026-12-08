import { and, asc, eq, gte, inArray } from "drizzle-orm";

import { normalisePlate } from "#/features/quote/plate";
import type { Db } from "#/server/db/client";
import { policies, properties, vehicles } from "#/server/db/schema";
import type { Tx } from "#/server/db/tx";

// Cover a customer already holds (6.1c, decision 1): the one rule behind the quote save, the
// checkout, the purchase and My quotes. A home matches on its own address; a car on its plate, or
// failing that on its make, model, variant and year.

export type HeldKind = "registration" | "model" | "address";
export type HeldAt = "save" | "purchase";

export interface HeldMatch {
  kind: HeldKind;
  policyReference: string;
  product: "car" | "home";
  /** "2024 Tesla Model 3 RWD" for a car, the address line for a home */
  label: string;
}

export type CarFacts = {
  product: "car";
  registration: string | null;
  catalogueVariantId: string | null;
  make: string;
  model: string;
  variant: string;
  year: number;
  /** The plate was typed on the gate's second-car step: the customer says it's a different car */
  registrationConfirmed?: boolean;
};
export type HomeFacts = { product: "home"; addressLine1: string; postcode: string };
export type ItemFacts = CarFacts | HomeFacts;

export interface HeldItem {
  policyReference: string;
  facts: ItemFacts;
}

const text = (value: string): string => value.trim().replace(/\s+/g, " ").toLowerCase();
const postcode = (value: string): string => value.replace(/\s+/g, "").toUpperCase();
const plate = (value: string | null): string | null => {
  const normal = value === null ? "" : normalisePlate(value);
  return normal === "" ? null : normal;
};

export function carLabel(car: Pick<CarFacts, "year" | "make" | "model" | "variant">): string {
  return `${car.year} ${car.make} ${car.model} ${car.variant}`;
}

function sameModel(a: CarFacts, b: CarFacts): boolean {
  if (
    a.catalogueVariantId &&
    b.catalogueVariantId &&
    a.catalogueVariantId !== b.catalogueVariantId
  ) {
    return false;
  }
  return (
    a.year === b.year &&
    text(a.make) === text(b.make) &&
    text(a.model) === text(b.model) &&
    text(a.variant) === text(b.variant)
  );
}

/** Spec decision 1's three cases for a car that matches on its model alone */
function modelCounts(item: CarFacts, held: CarFacts, at: HeldAt): boolean {
  const mine = plate(item.registration);
  const theirs = plate(held.registration);
  if (mine === null) return true;
  if (theirs !== null) return false;
  return at === "save" && !item.registrationConfirmed;
}

/** Pure: a definite match (plate or address) before a model match; otherwise held order */
export function matchHeld(
  item: ItemFacts,
  held: readonly HeldItem[],
  at: HeldAt,
): HeldMatch | null {
  if (item.product === "home") {
    const found = held.find(
      (h) =>
        h.facts.product === "home" &&
        text(h.facts.addressLine1) === text(item.addressLine1) &&
        postcode(h.facts.postcode) === postcode(item.postcode),
    );
    if (!found || found.facts.product !== "home") return null;
    return {
      kind: "address",
      policyReference: found.policyReference,
      product: "home",
      label: found.facts.addressLine1,
    };
  }
  const cars = held.flatMap((h) =>
    h.facts.product === "car" ? [{ policyReference: h.policyReference, car: h.facts }] : [],
  );
  const mine = plate(item.registration);
  const byPlate = mine === null ? undefined : cars.find((h) => plate(h.car.registration) === mine);
  if (byPlate) {
    return {
      kind: "registration",
      policyReference: byPlate.policyReference,
      product: "car",
      label: carLabel(byPlate.car),
    };
  }
  const byModel = cars.find((h) => sameModel(item, h.car) && modelCounts(item, h.car, at));
  if (!byModel) return null;
  return {
    kind: "model",
    policyReference: byModel.policyReference,
    product: "car",
    label: carLabel(byModel.car),
  };
}

/** The customer's live car and home policies (active, not ended by `today`), oldest first */
export async function heldItems(
  db: Tx | Db,
  customerId: string,
  today: string,
): Promise<HeldItem[]> {
  const rows = await db
    .select({
      reference: policies.reference,
      product: policies.product,
      registration: vehicles.registration,
      catalogueVariantId: vehicles.catalogueVariantId,
      make: vehicles.make,
      model: vehicles.model,
      variant: vehicles.variant,
      year: vehicles.year,
      addressLine1: properties.addressLine1,
      postcode: properties.postcode,
    })
    .from(policies)
    .leftJoin(vehicles, eq(vehicles.quoteItemId, policies.quoteItemId))
    .leftJoin(properties, eq(properties.quoteItemId, policies.quoteItemId))
    .where(
      and(
        eq(policies.customerId, customerId),
        inArray(policies.product, ["car", "home"]),
        eq(policies.status, "active"),
        gte(policies.endsOn, today),
      ),
    )
    .orderBy(asc(policies.createdAt), asc(policies.id));
  return rows.flatMap((r): HeldItem[] => {
    if (
      r.product === "car" &&
      r.make !== null &&
      r.model !== null &&
      r.variant !== null &&
      r.year !== null
    ) {
      return [
        {
          policyReference: r.reference,
          facts: {
            product: "car",
            registration: r.registration,
            catalogueVariantId: r.catalogueVariantId,
            make: r.make,
            model: r.model,
            variant: r.variant,
            year: r.year,
          },
        },
      ];
    }
    if (r.product === "home" && r.addressLine1 !== null && r.postcode !== null) {
      return [
        {
          policyReference: r.reference,
          facts: { product: "home", addressLine1: r.addressLine1, postcode: r.postcode },
        },
      ];
    }
    return [];
  });
}

/** Per item, in order: the held policy it matches, or null */
export async function heldCover(
  db: Tx | Db,
  customerId: string,
  items: readonly ItemFacts[],
  today: string,
  at: HeldAt,
): Promise<(HeldMatch | null)[]> {
  if (items.length === 0) return [];
  const held = await heldItems(db, customerId, today);
  return items.map((item) => matchHeld(item, held, at));
}
