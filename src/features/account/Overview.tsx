import { Link, useNavigate } from "@tanstack/react-router";
import { useId, type ReactNode } from "react";

import { Badge } from "#/components/display/Badge";
import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import { tierName } from "#/features/quote/labels";
import { seedFromAccount, startFresh, startFromAccount } from "#/features/quote/journey-store";
import { savingSentence } from "#/features/quote/multi-policy";
import { todayIso } from "#/features/quote/schemas/dates";
import { formatPounds } from "#/features/rating/money";
import { statusBadge } from "#/features/claims/status-labels";
import { LeaveReviewCard } from "#/features/reviews/LeaveReviewCard";
import type { OpenClaimsSummary } from "#/server/data/claims";
import type { AccountCustomer } from "#/server/data/multi-policy";
import type { NextPayment, PolicyListItem } from "#/server/data/policies";
import type { ReviewPrompt } from "#/server/data/reviews";

import type { AddOffer } from "./add-product";

import {
  bundleSaving,
  carAndHome,
  greetingLine,
  groupByBundle,
  isCovered,
  longDay,
  pairRenewals,
  type PolicyGroup,
  type RenewalPair,
  isHeld,
  overviewStats,
  rowStatus,
  shortDay,
  type CarAndHome,
} from "./overview-model";

// The Overview at /account (6.1; Figma 01 258:3608, 02 258:3635, 03 258:3659): a greeting, the stat
// cards (Open claims since 6.6) and the customer's policies by what they insure. The add-product
// card is 6.1b.

export function Overview({
  name,
  policies,
  nextPayment,
  now,
  offers = [],
  customer = null,
  openClaims = { count: 0, newest: null, newMessages: 0 },
  reviewPrompt = null,
}: {
  /** "Leave a review" (6.7, decision 9): the policy to ask about, or null */
  reviewPrompt?: ReviewPrompt | null;
  /** The Open claims card (6.6, decision 17) */
  openClaims?: OpenClaimsSummary;
  name: string;
  policies: PolicyListItem[];
  nextPayment: NextPayment;
  /** From the loader, so the server and the browser render the same day (and greeting) */
  now: Date;
  /** A card for each buyable product this customer doesn't hold (6.1b) */
  offers?: AddOffer[];
  /** The record a card copies into the new journey. Null before a first quote is saved. */
  customer?: AccountCustomer | null;
}) {
  const today = todayIso(now);
  const firstName = name.trim().split(/\s+/)[0] ?? "";
  const covered = policies.some((p) => isCovered(p, today));
  const stats = overviewStats(policies, today);
  const savingPence = stats.bundleSavingPence + stats.earnedSavingPence;

  return (
    <>
      <div>
        <p className="ovw__date">{greetingLine(now)}</p>
        <h1 className="account__title">
          Hi{firstName ? ` ${firstName}` : ""}
          {covered ? ", you’re covered." : ""}
        </h1>
      </div>
      {stats.held > 0 ? (
        <div className="ovw__stats">
          <Stat label="Policies" value={String(stats.held)} />
          <NextPaymentStat
            next={nextPayment}
            manage={policies.some((p) => p.monthly && isHeld(p, today))}
          />
          <Stat
            label="A year"
            value={formatPounds(stats.yearPence)}
            sub={
              savingPence > 0
                ? `after your ${formatPounds(savingPence)} ${stats.earnedSavingPence ? "saving" : "bundle saving"}`
                : null
            }
          />
          <OpenClaimsStat summary={openClaims} />
        </div>
      ) : null}
      {reviewPrompt ? <LeaveReviewCard prompt={reviewPrompt} /> : null}
      <YourPolicies
        policies={policies}
        customer={customer}
        today={today}
        celebrate={carAndHome(policies, stats, today)}
      />
      <AddProduct offers={offers} customer={customer} />
    </>
  );
}

function AddProduct({
  offers,
  customer,
}: {
  offers: AddOffer[];
  customer: AccountCustomer | null;
}) {
  const navigate = useNavigate();
  if (offers.length === 0 || !customer) return null;
  return (
    <div className="ovw__adds">
      {offers.map((offer) => {
        const addingHome = offer.product === "home";
        const label = addingHome ? "Add home insurance" : "Add car insurance";
        return (
          <Card key={offer.product} padding="lg" as="section" className="ovw__add">
            {offer.savingRate != null ? (
              <p>{savingSentence(addingHome ? "car" : "home", offer.savingRate)}</p>
            ) : null}
            <button
              type="button"
              className="kb-btn kb-btn--accent kb-btn--md"
              onClick={() => {
                startFromAccount(offer.product, {
                  firstName: customer.firstName,
                  lastName: customer.lastName,
                  dateOfBirth: customer.dateOfBirth,
                  addressLine1: customer.addressLine1,
                  addressLine2: customer.addressLine2 ?? undefined,
                  town: customer.town,
                  postcode: customer.postcode,
                });
                void navigate({
                  to: addingHome ? "/quote/home" : "/quote/car",
                  search: { postcode: customer.postcode },
                });
              }}
            >
              <span>{label}</span>
            </button>
          </Card>
        );
      })}
    </div>
  );
}

function Stat({
  label,
  value,
  sub = null,
  tone,
  children,
}: {
  label: string;
  value: string;
  sub?: string | null;
  tone?: "warning";
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <Card padding="md" className="ovw__stat">
      <div role="group" aria-labelledby={id}>
        <p id={id} className="ovw__stat-label">
          {label}
        </p>
        <p
          className={
            tone === "warning" ? "ovw__stat-value ovw__stat-value--warning" : "ovw__stat-value"
          }
        >
          {value}
        </p>
        {sub ? <p className="ovw__stat-sub">{sub}</p> : null}
        {children}
      </div>
    </Card>
  );
}

/** "Open claims" (6.6, decision 17; Figma 304:9186, 304:9300): the count, the newest, new messages */
function OpenClaimsStat({ summary }: { summary: OpenClaimsSummary }) {
  const badge = summary.newest ? statusBadge(summary.newest.status) : null;
  return (
    <Stat label="Open claims" value={String(summary.count)}>
      {summary.newest && badge ? (
        <div className="ovw__claim">
          <span className="ovw__claim-ref">{summary.newest.reference}</span>
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </div>
      ) : (
        <p className="ovw__stat-sub">Nothing open</p>
      )}
      {summary.newMessages > 0 ? (
        <p className="ovw__claim-new">
          {summary.newMessages} new message{summary.newMessages === 1 ? "" : "s"}
        </p>
      ) : null}
      <a href="/account/claims" className="ovw__stat-link ovw__claim-link">
        View claims
      </a>
    </Stat>
  );
}

function NextPaymentStat({ next, manage }: { next: NextPayment; manage: boolean }) {
  const link = manage ? (
    // A full page load, never a preload: /account/billing makes a Stripe portal session each time
    // it loads (5.6b, decision 9)
    <Link to="/account/billing" reloadDocument className="ovw__stat-link">
      Manage payments
    </Link>
  ) : null;
  if (next.kind === "overdue") {
    return (
      <Stat
        label="Next payment"
        value="Payment due"
        tone="warning"
        sub={`${formatPounds(next.outstandingPence)} outstanding`}
      >
        {link}
      </Stat>
    );
  }
  if (next.kind === "due") {
    return (
      <Stat
        label="Next payment"
        value={formatPounds(next.amountPence)}
        sub={`on ${shortDay(next.dueOn)}`}
      >
        {link}
      </Stat>
    );
  }
  return (
    <Stat label="Next payment" value="All paid for this year">
      {link}
    </Stat>
  );
}

/** "Get a quote", whatever is held (6.1c, decisions 11 and 12): both journeys start fresh */
function GetAQuote({ customer }: { customer: AccountCustomer | null }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="kb-btn kb-btn--secondary kb-btn--md"
      onClick={() => {
        if (customer) startFresh(seedFromAccount(customer));
        void navigate({ to: "/quote", search: customer ? { postcode: customer.postcode } : {} });
      }}
    >
      Get a quote
    </button>
  );
}

function YourPolicies({
  policies,
  customer,
  today,
  celebrate,
}: {
  policies: PolicyListItem[];
  /** Seeds "Get a quote" (6.1c, decision 11) */
  customer: AccountCustomer | null;
  today: string;
  /** The car + home banner, which stands in for the bundles' own headings */
  celebrate: CarAndHome | null;
}) {
  return (
    <Card padding="lg" as="section" className="ovw__policies" aria-labelledby="policies-title">
      <div className="ovw__policies-head">
        <h2 id="policies-title" className="ovw__title">
          Your policies
        </h2>
        <div className="ovw__policies-actions">
          <GetAQuote customer={customer} />
          <Link to="/quote/retrieve" className="kb-btn kb-btn--secondary kb-btn--md">
            <span>My quotes</span>
          </Link>
        </div>
      </div>
      {policies.length === 0 ? (
        <div className="ovw__empty">
          <p>You don’t have any policies yet.</p>
          <Link to="/quote" className="kb-btn kb-btn--accent kb-btn--md">
            <span>Get a quote</span>
          </Link>
        </div>
      ) : celebrate ? (
        <>
          <CarAndHomeBanner {...celebrate} />
          <PolicyList policies={policies} today={today} grouped={false} />
        </>
      ) : (
        <PolicyList policies={policies} today={today} />
      )}
    </Card>
  );
}

/**
 * The policies, each row a link to its page (6.2, decision 2), with a bundle's policies under its
 * heading. Ungrouped, the bundles still sit together, car first.
 */
export function PolicyList({
  policies,
  today,
  grouped = true,
}: {
  policies: PolicyListItem[];
  today: string;
  grouped?: boolean;
}) {
  // A renewed car or home shows both years under it, grouped or not (6.3e, Damion chose B);
  // the rest as before. Each entry sits where its first policy falls in the list.
  const { pairs, rest } = pairRenewals(policies);
  const pairOf = new Map<string, RenewalPair>();
  for (const pair of pairs) pairOf.set(pair.thisYear.id, pair).set(pair.nextYear.id, pair);
  // Ungrouped, a bundle's policies still sit together, car first, just without the heading
  const groups = groupByBundle(rest);
  const groupOf = new Map<string, PolicyGroup>();
  for (const group of groups) for (const p of group.policies) groupOf.set(p.id, group);
  const entries: (RenewalPair | PolicyGroup)[] = [];
  for (const policy of policies) {
    const entry = pairOf.get(policy.id) ?? groupOf.get(policy.id)!;
    if (!entries.includes(entry)) entries.push(entry);
  }
  return (
    <ul className="ovw__list">
      {entries.map((entry) =>
        "thisYear" in entry ? (
          <YearsGroup key={entry.thisYear.id} pair={entry} today={today} />
        ) : entry.bundle && !grouped ? (
          entry.policies.map((policy) => (
            <PolicyRow key={policy.id} policy={policy} today={today} />
          ))
        ) : entry.bundle ? (
          <li key={entry.bundle.id}>
            <div role="group" aria-labelledby={`bundle-${entry.bundle.id}`} className="ovw__bundle">
              <div className="ovw__bundle-head">
                <span className="ovw__bundle-icons" aria-hidden="true">
                  <Icon name="car" size={20} />
                  <Icon name="house" size={20} />
                </span>
                <div>
                  <p id={`bundle-${entry.bundle.id}`} className="ovw__bundle-title">
                    Car + home bundle
                  </p>
                  <BundleSavingLine members={entry.policies} today={today} />
                </div>
              </div>
              <ul className="ovw__list">
                {entry.policies.map((policy) => (
                  <PolicyRow key={policy.id} policy={policy} today={today} />
                ))}
              </ul>
            </div>
          </li>
        ) : (
          <PolicyRow key={entry.policies[0]!.id} policy={entry.policies[0]!} today={today} />
        ),
      )}
    </ul>
  );
}

/** "You save £83.34 a year", or once one is cancelled, what the other still saves (6.3d) */
function BundleSavingLine({ members, today }: { members: PolicyListItem[]; today: string }) {
  const { pence, on } = bundleSaving(members, today);
  if (!pence) return null;
  return (
    <p className="ovw__bundle-saving">
      You save {formatPounds(pence)} a year{on ? ` on your ${on}` : ""}
    </p>
  );
}

/** A whole-pound saving drops the pence, as the frame's "£96" does */
const savingPounds = (pence: number) => formatPounds(pence).replace(/\.00$/, "");

function bannerLine(savedOn: CarAndHome["savedOn"]): string {
  switch (savedOn) {
    case "home":
      return "Your home insurance costs less because you already insure your car with us.";
    case "car":
      return "Your car insurance costs less because you already insure your home with us.";
    case "both":
      return "Covered together, so you pay less for both.";
    case null:
      return "Your car and home are covered. One less thing to think about.";
    default: {
      const unhandled: never = savedOn;
      return unhandled;
    }
  }
}

/** Car + home, celebrated (Figma 258:3711), with the yearly saving when there is one */
function CarAndHomeBanner({ savingPence, savedOn }: CarAndHome) {
  return (
    <div role="group" aria-labelledby="car-home-title" className="ovw__celebrate">
      <div className="ovw__celebrate-main">
        <div className="ovw__celebrate-eyebrow">
          <span className="ovw__celebrate-tile" aria-hidden="true">
            <Icon name="car" size={24} />
          </span>
          <span className="ovw__celebrate-tile" aria-hidden="true">
            <Icon name="house" size={24} />
          </span>
          <p className="ovw__overline">Bundle activated</p>
        </div>
        <h3 id="car-home-title" className="ovw__celebrate-title">
          Car + home. Better together.
        </h3>
        <p className="ovw__celebrate-text">{bannerLine(savedOn)}</p>
      </div>
      {savingPence > 0 ? (
        <div className="ovw__celebrate-saving">
          <p className="ovw__overline">A little bundle brilliance</p>
          <p className="ovw__celebrate-amount">{savingPounds(savingPence)}</p>
          <p className="ovw__celebrate-every">saved every year</p>
          <p className="ovw__celebrate-note">Already included in your price</p>
        </div>
      ) : null}
    </div>
  );
}

/** What the policy insures: the plate (or an icon) to lead the row, and the car or the address */
export function insured(policy: PolicyListItem): { lead: ReactNode; name: string } {
  const { label } = policy;
  const icon = (name: "car" | "house") => <Icon name={name} size={24} className="ovw__row-icon" />;
  if (label?.kind === "car") {
    return {
      lead: label.plate ? <span className="kb-plate">{label.plate}</span> : icon("car"),
      name: `${label.make} ${label.model}`,
    };
  }
  if (label?.kind === "home") return { lead: icon("house"), name: `${label.line1}, ${label.town}` };
  return { lead: icon(policy.product === "home" ? "house" : "car"), name: policy.reference };
}

/**
 * A renewed car or home (6.3e, Damion chose B): the car or home once, then "This year" and
 * "Next year", each a link to its own policy page
 */
function YearsGroup({ pair, today }: { pair: RenewalPair; today: string }) {
  const { lead, name } = insured(pair.thisYear);
  const id = `years-${pair.thisYear.id}`;
  const thisStatus = rowStatus(pair.thisYear, today);
  const { nextYear } = pair;
  return (
    <li>
      <div role="group" aria-labelledby={id} className="ovw__bundle">
        <div className="ovw__bundle-head">
          <div className="ovw__row-lead">{lead}</div>
          <div>
            <p id={id} className="ovw__bundle-title">
              {name}
            </p>
            <p className="ovw__row-meta">{tierName(pair.thisYear.coverLevel)}</p>
          </div>
        </div>
        <ul className="ovw__list">
          <YearRow
            policy={pair.thisYear}
            label="This year"
            detail={`${longDay(pair.thisYear.startsOn)} – ${longDay(pair.thisYear.endsOn)}`}
            badge={
              <Badge tone={thisStatus.tone} dot>
                {thisStatus.label}
              </Badge>
            }
          />
          <YearRow
            policy={nextYear}
            label="Next year"
            detail={`from ${longDay(nextYear.startsOn)} · ${formatPounds(nextYear.annualTotalPence)}`}
            badge={
              <Badge tone="neutral" dot>
                Renewed
              </Badge>
            }
          />
        </ul>
      </div>
    </li>
  );
}

function YearRow({
  policy,
  label,
  detail,
  badge,
}: {
  policy: PolicyListItem;
  label: string;
  detail: string;
  badge: ReactNode;
}) {
  return (
    <li>
      <Link
        to="/account/policies/$reference"
        params={{ reference: policy.reference }}
        className="ovw__row ovw__row--year"
      >
        <p className="ovw__year-label">{label}</p>
        <div className="ovw__row-main">
          <p className="ovw__row-meta">
            <span className="ovw__year-ref">{policy.reference}</span> · {detail}
          </p>
        </div>
        <div className="ovw__row-status">{badge}</div>
        <Icon name="chevron-right" size={20} className="ovw__row-chevron" />
      </Link>
    </li>
  );
}

function PolicyRow({ policy, today }: { policy: PolicyListItem; today: string }) {
  const status = rowStatus(policy, today);
  const { lead, name } = insured(policy);
  return (
    <li>
      <Link
        to="/account/policies/$reference"
        params={{ reference: policy.reference }}
        className="ovw__row"
      >
        <div className="ovw__row-lead">{lead}</div>
        <div className="ovw__row-main">
          <p className="ovw__row-name">{name}</p>
          <p className="ovw__row-meta">{tierName(policy.coverLevel)}</p>
          {policy.status === "lapsed" && status.label === "Lapsed" ? (
            <p className="ovw__row-meta">
              Your payment didn’t go through. Update your card to restart your cover.
            </p>
          ) : null}
        </div>
        <div className="ovw__row-status">
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
          {status.date ? <p className="ovw__row-meta">{status.date}</p> : null}
        </div>
        <Icon name="chevron-right" size={20} className="ovw__row-chevron" />
      </Link>
    </li>
  );
}
