import type { PolicyListItem } from "#/server/data/policies";
import { ukDateFormat } from "#/lib/uk-date";

// The Overview's sums and labels (6.1, decisions 3–5; Figma 258:3608, 258:3635). Dates are the
// stored YYYY-MM-DD strings, compared with London's today (todayIso), so they never shift by a
// time zone.

/** Cover has run its term: the day after `endsOn` has come */
const hasEnded = (p: { endsOn: string }, today: string) => p.endsOn < today;

/** Counted on the Overview: in force or starting later, or lapsed (it restarts on a new card) */
export function isHeld(p: { status: string; endsOn: string }, today: string): boolean {
  return (p.status === "active" || p.status === "lapsed") && !hasEnded(p, today);
}

/** "You're covered": in force or starting later. A lapsed policy alone isn't cover */
export function isCovered(p: { status: string; endsOn: string }, today: string): boolean {
  return p.status === "active" && !hasEnded(p, today);
}

export interface OverviewStats {
  held: number;
  yearPence: number;
  /**
   * The bundles' savings: a whole bundle's while all of it is held, else the held policies' own
   * shares, which they keep until renewal (6.3d, decision 8)
   */
  bundleSavingPence: number;
  /** Savings earned by an earlier policy, while this one is held and that one is active (6.1b) */
  earnedSavingPence: number;
}

/**
 * What a bundle still saves: its whole saving while every policy in it is held, else the held
 * policies' own shares (6.3d, decision 8), with the product when only one is left
 */
export function bundleSaving(
  members: PolicyListItem[],
  today: string,
): { pence: number; on: "car" | "home" | null } {
  const held = members.filter((p) => isHeld(p, today));
  if (held.length === members.length) {
    return { pence: members[0]?.bundle?.savingPence ?? 0, on: null };
  }
  const pence = held.reduce((total, p) => total + (p.bundle?.ownSavingPence ?? 0), 0);
  const [only] = held;
  return {
    pence,
    on:
      held.length === 1 && (only!.product === "car" || only!.product === "home")
        ? only!.product
        : null,
  };
}

/**
 * The stat cards. Each premium is already after its saving (5.7b, 6.1b), so the year is a plain
 * sum; a bundle's saving is named while any of it is held (bundleSaving), and an earned one only
 * while the policy that earned it is still active.
 */
export function overviewStats(policies: PolicyListItem[], today: string): OverviewStats {
  // Next year's policy, bought but not started, is the same car or home as the one still held: it
  // isn't counted twice (6.3e)
  const heldIds = new Set(policies.filter((p) => isHeld(p, today)).map((p) => p.id));
  const upcoming = (p: PolicyListItem) =>
    p.renewalOfPolicyId != null && heldIds.has(p.renewalOfPolicyId) && p.startsOn > today;
  const held = policies.filter((p) => isHeld(p, today) && !upcoming(p));
  const bundles = new Map<string, PolicyListItem[]>();
  for (const p of policies) {
    if (p.bundle) bundles.set(p.bundle.id, [...(bundles.get(p.bundle.id) ?? []), p]);
  }
  return {
    held: held.length,
    yearPence: held.reduce((total, p) => total + p.annualPremiumPence, 0),
    bundleSavingPence: [...bundles.values()].reduce(
      (total, members) => total + bundleSaving(members, today).pence,
      0,
    ),
    earnedSavingPence: earnedSavings(held, today).reduce(
      (total, p) => total + p.earnedBy.savingPence,
      0,
    ),
  };
}

/** Held policies whose earned saving still counts: the policy that earned it is active */
function earnedSavings(policies: PolicyListItem[], today: string) {
  const covering = new Set(policies.filter((p) => isCovered(p, today)).map((p) => p.id));
  return policies.filter(
    (p): p is PolicyListItem & { earnedBy: NonNullable<PolicyListItem["earnedBy"]> } =>
      isHeld(p, today) && p.earnedBy != null && covering.has(p.earnedBy.policyId),
  );
}

export interface CarAndHome {
  savingPence: number;
  /** Which price the saving came off: one product's earned saving, or both (a bundle); null with none */
  savedOn: "car" | "home" | "both" | null;
}

/**
 * The car + home banner (Figma 258:3711): an active car and an active home, however they were
 * bought. The saving is what the stats name, so a pair bought apart with no saving shows no £.
 */
export function carAndHome(
  policies: PolicyListItem[],
  stats: OverviewStats,
  today: string,
): CarAndHome | null {
  const covers = (product: string) =>
    policies.some((p) => p.product === product && isCovered(p, today));
  if (!covers("car") || !covers("home")) return null;
  const savingPence = stats.bundleSavingPence + stats.earnedSavingPence;
  const earnedOn = new Set(earnedSavings(policies, today).map((p) => p.product));
  const [only] = earnedOn;
  const savedOn =
    savingPence === 0
      ? null
      : stats.bundleSavingPence === 0 && earnedOn.size === 1 && (only === "car" || only === "home")
        ? only
        : "both";
  return { savingPence, savedOn };
}

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const SHORT = ukDateFormat({ day: "numeric", month: "short", timeZone: "UTC" });
const LONG = ukDateFormat({
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "1 Dec" */
export const shortDay = (iso: string) => SHORT.format(utc(iso));
/** "14 Mar 2027" */
export const longDay = (iso: string) => LONG.format(utc(iso));

/** The day after `iso`: a policy renews the day after its cover ends */
export function dayAfter(iso: string): string {
  const next = utc(iso);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export interface RowStatus {
  tone: "success" | "warning" | "neutral";
  label: string;
  date: string | null;
}

export function rowStatus(
  p: Pick<PolicyListItem, "status" | "startsOn" | "endsOn"> & { renewedStartsOn?: string | null },
  today: string,
): RowStatus {
  if (p.status === "cancelled") return { tone: "neutral", label: "Cancelled", date: null };
  if (hasEnded(p, today)) {
    return { tone: "neutral", label: "Ended", date: `Ended ${longDay(p.endsOn)}` };
  }
  if (p.status === "lapsed") return { tone: "warning", label: "Lapsed", date: null };
  // Renewed, next year not started yet (6.3e, decision 10)
  const renews = p.renewedStartsOn
    ? `Renewed: starts ${longDay(p.renewedStartsOn)}`
    : `Renews ${longDay(dayAfter(p.endsOn))}`;
  if (p.startsOn > today) {
    // The year too when it isn't this one: a renewed home lists both years' starts (6.3e)
    const day =
      p.startsOn.slice(0, 4) === today.slice(0, 4) ? shortDay(p.startsOn) : longDay(p.startsOn);
    return { tone: "success", label: `Starts ${day}`, date: renews };
  }
  return { tone: "success", label: "Active", date: renews };
}

const GREETING_DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "Europe/London",
});

/** "Wednesday 18 November", in London */
export function greetingLine(now: Date): string {
  return GREETING_DAY.format(now).replace(",", "");
}

export interface PolicyGroup {
  bundle: PolicyListItem["bundle"];
  policies: PolicyListItem[];
}

/** Bundled policies together where the first of them falls in the list, car first (5.7b) */
export function groupByBundle(policies: PolicyListItem[]): PolicyGroup[] {
  const groups: PolicyGroup[] = [];
  const byBundle = new Map<string, PolicyListItem[]>();
  for (const policy of policies) {
    if (!policy.bundle) {
      groups.push({ bundle: null, policies: [policy] });
      continue;
    }
    const members = byBundle.get(policy.bundle.id);
    if (members) {
      members.push(policy);
      continue;
    }
    const group = { bundle: policy.bundle, policies: [policy] };
    byBundle.set(policy.bundle.id, group.policies);
    groups.push(group);
  }
  for (const group of groups) {
    group.policies.sort((a, b) => (a.product === b.product ? 0 : a.product === "car" ? -1 : 1));
  }
  return groups;
}

/** A policy and next year's, both still listed: one car or home, shown as two years (6.3e) */
export interface RenewalPair {
  thisYear: PolicyListItem;
  nextYear: PolicyListItem;
}

/**
 * Next year's policies paired with the ones they renew, while both are listed (Damion chose B,
 * 30 Nov 2026: grouped under the home or car, "This year" and "Next year"). Once this year has
 * ended it drops off the list, and next year is an ordinary row.
 */
export function pairRenewals(policies: PolicyListItem[]): {
  pairs: RenewalPair[];
  rest: PolicyListItem[];
} {
  const byId = new Map(policies.map((p) => [p.id, p]));
  const pairs: RenewalPair[] = [];
  const paired = new Set<string>();
  for (const nextYear of policies) {
    const thisYear = nextYear.renewalOfPolicyId ? byId.get(nextYear.renewalOfPolicyId) : undefined;
    if (!thisYear || paired.has(thisYear.id)) continue;
    pairs.push({ thisYear, nextYear });
    paired.add(thisYear.id).add(nextYear.id);
  }
  return { pairs, rest: policies.filter((p) => !paired.has(p.id)) };
}
