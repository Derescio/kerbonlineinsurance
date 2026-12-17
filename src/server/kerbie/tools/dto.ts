import {
  documentFilename,
  documentHref,
  documentTitles,
  policyDocuments,
} from "#/features/account/documents";
import { dayAfter, longDay } from "#/features/account/overview-model";
import { statusBadge } from "#/features/claims/status-labels";
import type { KerbieDisplay } from "#/features/kerbie/display";
import type {
  PublicProduct,
  PublicReview,
  PublicReviewSummary,
} from "#/features/reviews/public/types";
import { todayIso } from "#/features/quote/schemas/dates";
import type { KerbieClaimSource } from "#/server/data/claims";
import type { NextPayment, PolicyDetail, PolicyListItem } from "#/server/data/policies";

// What each Kerbie tool tells the model and what it shows the panel (7.4, decisions 3, 4, 5, 22, 23
// and 26). Pure: the sources read the database, these only choose fields. Each model DTO is the
// facts an answer needs, as ISO days and pence; nothing in it is a link, an address the customer
// didn't ask about, an amount paid on a claim or a word a reviewer wrote.

/** At most this many policies or claims reach the model (decision 1) */
export const MAX_ROWS = 5;

/** Live, renewed or ended within the last 12 months (decision 1) */
function isRecent(policy: { status: string; endsOn: string }, today: string): boolean {
  if (policy.status === "active" || policy.status === "lapsed") return true;
  const yearAgo = new Date(`${today}T00:00:00Z`);
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  return policy.endsOn >= yearAgo.toISOString().slice(0, 10);
}

/** The recent ones, the 5 that started latest if there are more, in the account's own order */
export function keptPolicies<T extends { status: string; endsOn: string; startsOn: string }>(
  policies: T[],
  today: string,
): T[] {
  const recent = policies.filter((p) => isRecent(p, today));
  if (recent.length <= MAX_ROWS) return recent;
  const newest = new Set(
    [...recent].sort((a, b) => b.startsOn.localeCompare(a.startsOn)).slice(0, MAX_ROWS),
  );
  return recent.filter((p) => newest.has(p));
}

type Insures =
  | { make: string; model: string; plate: string | null }
  | { line1: string; town: string }
  | null;

function insuresOf(policy: Pick<PolicyDetail, "car" | "home">): Insures {
  if (policy.car)
    return { make: policy.car.make, model: policy.car.model, plate: policy.car.registration };
  if (policy.home) return { line1: policy.home.addressLine1, town: policy.home.town };
  return null;
}

function insuresOfListItem(policy: PolicyListItem): Insures {
  const { label } = policy;
  if (label?.kind === "car") return { make: label.make, model: label.model, plate: label.plate };
  if (label?.kind === "home") return { line1: label.line1, town: label.town };
  return null;
}

/** "Volkswagen Golf" or "12 Elm Road, Reading", as the Overview names a policy */
function insuredName(policy: PolicyListItem): string {
  const { label } = policy;
  if (label?.kind === "car") return `${label.make} ${label.model}`;
  if (label?.kind === "home") return `${label.line1}, ${label.town}`;
  return policy.reference;
}

// --- getMyPolicies ---

type RenewalModel =
  | { stage: "early"; offerFrom: string }
  | { stage: "offered"; from: string; pricePence: number; per: "mo" | "yr" }
  | { stage: "needs_payment" }
  | { stage: "renewed"; startsOn: string; reference: string }
  | null;

function renewalOf(renewal: PolicyDetail["renewal"]): RenewalModel {
  if (!renewal) return null;
  switch (renewal.stage) {
    case "early":
      return { stage: "early", offerFrom: renewal.offerFrom };
    case "offered":
      return {
        stage: "offered",
        from: renewal.next.from,
        pricePence: renewal.next.pence,
        per: renewal.next.per,
      };
    case "needs_payment":
      return { stage: "needs_payment" };
    case "renewed":
      return { stage: "renewed", startsOn: renewal.startsOn, reference: renewal.reference };
  }
}

type NextPaymentModel =
  | { kind: "due"; dueOn: string; pence: number }
  | { kind: "overdue"; pence: number }
  | { kind: "none" };

function nextPaymentOf(next: NextPayment): NextPaymentModel {
  if (next.kind === "due") return { kind: "due", dueOn: next.dueOn, pence: next.amountPence };
  if (next.kind === "overdue") return { kind: "overdue", pence: next.outstandingPence };
  return { kind: "none" };
}

export interface PoliciesModel {
  policies: {
    reference: string;
    product: string;
    insures: Insures;
    coverLevel: string;
    status: string;
    startsOn: string;
    endsOn: string;
    /**
     * The day a live policy renews: the day after its cover ends. Given, never left to the model:
     * the 16 Dec eval caught Kerbie working it out (K616)
     */
    renewsOn: string | null;
    renewal: RenewalModel;
    autoRenew: boolean;
    compulsoryExcessPence: number;
    voluntaryExcessPence: number;
    addons: string[];
    drivers: { firstName: string; lastName: string; main: boolean }[];
    plan: { kind: "monthly"; instalmentPence: number } | { kind: "annual"; yearPence: number };
  }[];
  nextPayment: NextPaymentModel;
}

const policyChip = (reference: string) => ({
  label: `From your policy · ${reference}`,
  href: `/account/policies/${reference}`,
  ref: reference,
});

export function policiesDto(src: {
  policies: PolicyDetail[];
  nextPayment: NextPayment;
  today: string;
}): { model: PoliciesModel; display: KerbieDisplay } {
  const kept = keptPolicies(src.policies, src.today);
  return {
    model: {
      policies: kept.map((p) => ({
        reference: p.reference,
        product: p.product,
        insures: insuresOf(p),
        coverLevel: p.coverLevel,
        status: p.status,
        startsOn: p.startsOn,
        endsOn: p.endsOn,
        renewsOn: p.status === "active" ? dayAfter(p.endsOn) : null,
        renewal: renewalOf(p.renewal),
        autoRenew: p.autoRenew,
        compulsoryExcessPence: p.compulsoryExcessPence,
        voluntaryExcessPence: p.voluntaryExcessPence,
        addons: p.addons.map((a) => a.addon),
        drivers: p.drivers.map((d) => ({
          firstName: d.firstName,
          lastName: d.lastName,
          main: d.isMain,
        })),
        plan:
          p.plan.kind === "monthly"
            ? { kind: "monthly", instalmentPence: p.plan.instalmentPence }
            : { kind: "annual", yearPence: p.annualTotalPence },
      })),
      nextPayment: nextPaymentOf(src.nextPayment),
    },
    display: { kind: "policies", chips: kept.map((p) => policyChip(p.reference)) },
  };
}

// --- getMyDocuments ---

export interface DocumentsModel {
  policies: {
    reference: string;
    product: string;
    insures: Insures;
    documents: { kind: "certificate" | "schedule"; date: string }[];
  }[];
}

export function documentsDto(src: { policies: PolicyListItem[]; today: string }): {
  model: DocumentsModel;
  display: KerbieDisplay;
} {
  const kept = keptPolicies(src.policies, src.today).map((policy) => ({
    policy,
    kinds: policyDocuments(policy, src.today),
  }));
  return {
    model: {
      policies: kept.map(({ policy, kinds }) => ({
        reference: policy.reference,
        product: policy.product,
        insures: insuresOfListItem(policy),
        documents: kinds.map((kind) => ({ kind, date: policy.boughtOn })),
      })),
    },
    display: {
      kind: "documents",
      groups: kept.map(({ policy, kinds }) => ({
        title: insuredName(policy),
        rows: kinds.map((kind) => ({
          title: documentTitles[kind],
          meta: `PDF · updated ${longDay(policy.boughtOn)}`,
          href: documentHref(policy.reference, kind),
          filename: documentFilename(policy.reference, kind),
        })),
      })),
      chip: { label: "From your documents", href: "/account/documents", ref: null },
    },
  };
}

// --- getMyClaims ---

export interface ClaimsModel {
  claims: {
    reference: string;
    policyReference: string;
    incidentType: string;
    status: string;
    incidentOn: string | null;
    submittedOn: string | null;
    settlement:
      | { state: "scheduled"; expectedOn: string }
      | { state: "paid"; paidOn: string }
      | null;
    newMessages: number;
  }[];
}

const londonDay = (at: Date | null) => (at ? todayIso(at) : null);

export function claimsDto(src: KerbieClaimSource[]): {
  model: ClaimsModel;
  display: KerbieDisplay;
} {
  const kept = src.slice(0, MAX_ROWS);
  return {
    model: {
      claims: kept.map((c) => ({
        reference: c.reference,
        policyReference: c.policyReference,
        incidentType: c.incidentType,
        status: statusBadge(c.status).label,
        incidentOn: londonDay(c.incidentAt),
        submittedOn: londonDay(c.submittedAt),
        settlement: !c.settlement
          ? null
          : c.settlement.status === "paid"
            ? { state: "paid", paidOn: londonDay(c.settlement.paidAt) ?? c.settlement.expectedOn }
            : { state: "scheduled", expectedOn: c.settlement.expectedOn },
        newMessages: c.unread,
      })),
    },
    display: {
      kind: "claims",
      chips: kept.map((c) => ({
        label: `From your claim · ${c.reference}`,
        href: `/account/claims/${c.reference}`,
        ref: c.reference,
      })),
    },
  };
}

// --- getReviewSummary ---

export interface ReviewsModel {
  product: PublicProduct | null;
  count: number;
  average: number | null;
  topTags: { tag: string; count: number }[];
}

/** A review body cut to `max` characters at a word, with an ellipsis (decision 5) */
export function trimQuote(body: string, max = 160): string {
  const text = body.trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:.–-]+$/, "")}…`;
}

export function reviewsDto(src: {
  summary: PublicReviewSummary;
  quotes: PublicReview[];
  product?: PublicProduct;
}): { model: ReviewsModel; display: KerbieDisplay } {
  return {
    model: {
      product: src.product ?? null,
      count: src.summary.count,
      average: src.summary.average,
      topTags: src.summary.tags.slice(0, 3).map((t) => ({ tag: t.tag, count: t.count })),
    },
    display: {
      kind: "reviews",
      average: src.summary.average,
      count: src.summary.count,
      quotes: src.quotes.map((q) => ({
        stars: q.rating,
        text: trimQuote(q.body),
        shownAs: q.shownAs,
        product: q.product,
      })),
      link: {
        label: "Read all reviews",
        href: src.product ? `/reviews?product=${src.product}` : "/reviews",
        ref: null,
      },
    },
  };
}
