import { todayIso } from "#/features/quote/schemas/dates";
import type { IncidentType } from "#/server/db/schema/values";

// Each product's incident types, chips and copy (6.4, decision 2). The page and the server both
// read these: a check constraint can't see a claim's policy, so the server refuses a type or chip
// that isn't its product's.

export type ClaimProduct = "car" | "home";
export type { IncidentType };

const TYPES = {
  car: ["collision", "theft", "glass", "other"],
  home: ["escape_of_water", "fire", "theft", "storm", "accidental_damage", "other"],
} as const satisfies Record<ClaimProduct, readonly IncidentType[]>;

const TYPE_LABELS: Record<ClaimProduct, Partial<Record<IncidentType, string>>> = {
  // Figma Claims – Web step 2 (157:13237)
  car: {
    collision: "Collision or vehicle damage",
    theft: "Theft or attempted theft",
    glass: "Glass damage",
    other: "Something else",
  },
  home: {
    escape_of_water: "Escape of water",
    fire: "Fire",
    theft: "Burglary or theft",
    storm: "Storm",
    accidental_damage: "Accidental damage",
    other: "Something else",
  },
};

// One line under each type in step 1's "Your policy" box (Figma for car; home in the same voice)
const TYPE_HINTS: Record<ClaimProduct, Partial<Record<IncidentType, string>>> = {
  car: {
    collision: "Damage involving your car or another vehicle.",
    theft: "Vehicle or belongings stolen.",
    glass: "Windscreen, window or sunroof.",
    other: "Weather, fire, vandalism or another event.",
  },
  home: {
    escape_of_water: "A leak or burst pipe, or an appliance that flooded.",
    fire: "Fire, smoke or an explosion.",
    theft: "Someone broke in, or took things from your home or garden.",
    storm: "Wind, rain, hail or snow damage to your home.",
    accidental_damage: "Something broken or damaged by accident.",
    other: "Anything else that's damaged your home or belongings.",
  },
};

export function incidentHint(product: ClaimProduct, type: IncidentType): string {
  return TYPE_HINTS[product][type] ?? "";
}

export function incidentTypesFor(product: ClaimProduct): readonly IncidentType[] {
  return TYPES[product];
}

/** The type's label for that product; a type from the other product (seed data) falls back to car's or home's */
export function incidentLabel(product: ClaimProduct, type: IncidentType): string {
  // A product the app doesn't sell (dev's seeded business policies) falls back too (6.10)
  return TYPE_LABELS[product]?.[type] ?? TYPE_LABELS.car[type] ?? TYPE_LABELS.home[type] ?? type;
}

export const CAR_CHIPS = ["rearEnded", "otherVehicleInvolved", "injuries"] as const;
export const HOME_CHIPS = [
  "someoneElseResponsible",
  "homeUninhabitable",
  "emergencyRepairsDone",
] as const;
export type CarChip = (typeof CAR_CHIPS)[number];
export type HomeChip = (typeof HOME_CHIPS)[number];
export type ChipKey = CarChip | HomeChip;
export const ALL_CHIPS: readonly ChipKey[] = [...CAR_CHIPS, ...HOME_CHIPS];

const CHIP_LABELS: Record<ChipKey, string> = {
  rearEnded: "Rear-ended",
  otherVehicleInvolved: "Another vehicle involved",
  injuries: "Someone was injured",
  someoneElseResponsible: "Someone else caused it",
  homeUninhabitable: "I can't live in my home",
  emergencyRepairsDone: "I've had emergency repairs done",
};

export function chipsFor(product: ClaimProduct): readonly ChipKey[] {
  return product === "car" ? CAR_CHIPS : HOME_CHIPS;
}

export function chipLabel(_product: ClaimProduct, chip: ChipKey): string {
  return CHIP_LABELS[chip];
}

/** The chip that brings up "Other people involved" */
export function thirdPartyChip(product: ClaimProduct): ChipKey {
  return product === "car" ? "otherVehicleInvolved" : "someoneElseResponsible";
}

export function policeLabel(product: ClaimProduct): string {
  return product === "car" ? "The police attended" : "I've reported it to the police";
}

/** The days an incident can be on: from the start of cover to today, or to the end of cover */
export function incidentDayBounds({
  startsOn,
  endsOn,
  today,
}: {
  startsOn: string;
  endsOn: string;
  today: string;
}): { min: string; max: string } {
  return { min: startsOn, max: endsOn < today ? endsOn : today };
}

/** A claim can be started on a policy whose cover has started and not ended (decision 5) */
export function claimablePolicy(
  policy: { status: string; startsOn: string; endsOn: string },
  today: string,
): boolean {
  return policy.status === "active" && policy.startsOn <= today && today <= policy.endsOn;
}

const HOUR_MS = 60 * 60 * 1000;

/** A London day and time ("HH:MM") as a moment; a blank time is 12:00 (decision 7) */
export function toIncidentAt(day: string, time: string | null): Date {
  const utc = Date.parse(`${day}T${time ?? "12:00"}:00Z`);
  // London is UTC or one hour ahead. Try summer time first, and keep it if it lands on that day
  // and time in London
  const summer = new Date(utc - HOUR_MS);
  return fromIncidentAt(summer).day === day && londonTime(summer) === (time ?? "12:00")
    ? summer
    : new Date(utc);
}

const londonClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function londonTime(at: Date): string {
  return londonClock.format(at);
}

/** A stored moment as its London day and time */
export function fromIncidentAt(at: Date): { day: string; time: string | null } {
  return { day: todayIso(at), time: londonTime(at) };
}
