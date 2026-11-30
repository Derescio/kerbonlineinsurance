import { formatPounds } from "#/features/rating/money";
import type { StoredPolicy } from "#/server/data/policy-change-rows";

// The renewal's pure parts (6.3e): its days (decisions 5 and 6), next year's rating rows
// (decision 4) and the reason line (decision 8). Every day is a London ISO day; `endsOn` is the
// policy's last day of cover, as policies.ends_on is.

const DAY_MS = 86_400_000;

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Priced from 30 days before the end (the end included), charged 3 days before the new start */
export function renewalDays(endsOn: string): {
  offerFrom: string;
  paymentDay: string;
  startsOn: string;
} {
  const startsOn = addDays(endsOn, 1);
  return { offerFrom: addDays(endsOn, -29), paymentDay: addDays(startsOn, -3), startsOn };
}

export type RenewalStage = "early" | "offer" | "charge" | "ended";

/** Where a policy ending `endsOn` is on `today` */
export function renewalStage(endsOn: string, today: string): RenewalStage {
  const { offerFrom, paymentDay } = renewalDays(endsOn);
  if (today < offerFrom) return "early";
  if (today < paymentDay) return "offer";
  if (today <= endsOn) return "charge";
  return "ended";
}

/**
 * The policy's rows as next year prices them: the main driver's no-claims a year longer unless
 * there was a claim, and a car's mileage as the customer last gave it for the renewal. A copy:
 * the stored rows are left as they are.
 */
export function nextYearRows<T extends StoredPolicy>(
  stored: T,
  opts: { annualMileage?: number },
): T {
  if (stored.product !== "car") return stored;
  return {
    ...stored,
    vehicle: {
      ...stored.vehicle,
      annualMileage: opts.annualMileage ?? stored.vehicle.annualMileage,
    },
    drivers: stored.drivers.map((d) =>
      d.isMain && !stored.hasClaim ? { ...d, noClaimsYears: d.noClaimsYears + 1 } : { ...d },
    ),
  };
}

export interface ReasonInput {
  plan: "annual" | "monthly";
  /** As the boxes show them: per month for monthly, per year for annual */
  beforePence: number;
  afterPence: number;
  /** Each factor's multiplier this year and next, priced fresh (decision 8) */
  factorsBefore: Record<string, number>;
  factorsAfter: Record<string, number>;
  /** Next year is priced on another rating version */
  versionChanged: boolean;
  priceChangeReason: string | null;
  /** The main driver's no-claims years next year, when they grew */
  noClaimsYears: number | null;
}

/** A move smaller than this isn't named as the reason */
const NOTICEABLE = 0.005;

function factorWords(factor: string, up: boolean): string | null {
  switch (factor) {
    case "driver_age":
      return "the main driver is a year older";
    case "annual_mileage":
      return up
        ? "you’ve told us you’ll drive more miles"
        : "you’ve told us you’ll drive fewer miles";
    case "no_claims_years":
      return "your no-claims discount has grown";
    default:
      return null;
  }
}

/** "90p" under £1, otherwise "£12.40" */
const amount = (pence: number) => (pence < 100 ? `${pence}p` : formatPounds(pence));

/**
 * "Your price went up by 90p because repair costs have risen. Your no-claims discount grows to 6
 * years." The reason is whichever moved the price most in its own direction: a factor with words,
 * or the rating version, whose share is what the factors don't explain. None noticeable, or none
 * with words: the sentence ends after the amount.
 */
export function reasonLine(input: ReasonInput): string {
  const { beforePence, afterPence } = input;
  const grows =
    input.noClaimsYears !== null
      ? ` Your no-claims discount grows to ${input.noClaimsYears} years.`
      : "";
  if (afterPence === beforePence) return `Your price stays the same.${grows}`;
  const up = afterPence > beforePence;

  const candidates: { size: number; words: string | null }[] = [];
  let explained = 1;
  for (const [factor, before] of Object.entries(input.factorsBefore)) {
    const after = input.factorsAfter[factor];
    if (after === undefined || before <= 0) continue;
    const ratio = after / before;
    explained *= ratio;
    if (ratio > 1 === up && ratio !== 1) {
      candidates.push({ size: Math.abs(ratio - 1), words: factorWords(factor, up) });
    }
  }
  if (input.versionChanged) {
    const ratio = afterPence / beforePence / explained;
    if (ratio > 1 === up) {
      candidates.push({
        size: Math.abs(ratio - 1),
        words: input.priceChangeReason ?? "our prices have changed",
      });
    }
  }
  const biggest = candidates.sort((a, b) => b.size - a.size)[0];
  const because =
    biggest && biggest.size >= NOTICEABLE && biggest.words ? ` because ${biggest.words}` : "";
  const way = up ? "up" : "down";
  return `Your price went ${way} by ${amount(Math.abs(afterPence - beforePence))}${because}.${grows}`;
}
