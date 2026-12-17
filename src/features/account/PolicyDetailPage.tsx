import { Link, useRouter } from "@tanstack/react-router";
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { useToast } from "#/components/feedback/Toaster";
import type { OpenDialog } from "#/features/policy-changes/ChangeDialogs";
import {
  endsLine,
  KEPT_TOAST,
  POLICY_UPDATED,
  REFUNDED_AFTER_CHANGE,
} from "#/features/policy-changes/copy";

import { Badge } from "#/components/display/Badge";
import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import { Tooltip } from "#/components/feedback/Tooltip";
import { tierName } from "#/features/quote/labels";
import { PAYMENT_FAILED_LINE } from "#/features/renewals/copy";
import { propertyTypeLabel } from "#/features/quote/schemas/home-steps";
import { formatPounds } from "#/features/rating/money";
import { shownAs } from "#/features/reviews/review-model";
import { YourReviewCard } from "#/features/reviews/YourReviewCard";
import type { PolicyDetail } from "#/server/data/policies";

import { WaitingChangeCard } from "#/features/policy-changes/WaitingChangeCard";

import { DocumentList } from "./DocumentList";
import { documentFilename, documentHref, policyDocuments } from "./documents";
import { dayAfter, longDay, rowStatus } from "./overview-model";
import { driverLine, excessParts, fullName, insuredName, wholePounds } from "./policy-labels";

// Policy detail at /account/policies/{reference} (6.2; Figma Policy overview 183:3507). "Make a
// change" and the Drivers card's "+ Add" and "Remove" (6.3b) show on a car policy that can be
// changed online, with Cancel policy (6.3d) on car and home. While a cancellation waits for its day,
// the grid gives way to one line and the dates card says when it ends, with Keep my policy. With a
// payment owed, only Cancel policy shows, and it says to pay first. "Start a claim" (6.4) shows while cover runs.

// The dialogs load when one opens: they bring the address lookup, the occupation list and Stripe

const ChangeDialogs = lazy(() =>
  import("#/features/policy-changes/ChangeDialogs").then((m) => ({ default: m.ChangeDialogs })),
);
// Review renewal and Pay to renew (6.3e) load the same way
const ReviewRenewalDialog = lazy(() =>
  import("#/features/renewals/ReviewRenewalDialog").then((m) => ({
    default: m.ReviewRenewalDialog,
  })),
);
const KerbieActionDialog = lazy(() =>
  import("#/features/policy-changes/KerbieActionDialog").then((m) => ({
    default: m.KerbieActionDialog,
  })),
);
const PayToRenewDialog = lazy(() =>
  import("#/features/renewals/ReviewRenewalDialog").then((m) => ({
    default: m.PayToRenewDialog,
  })),
);

export function PolicyDetailPage({
  policy,
  today,
  returnedChange = null,
  returnedRenewal = null,
  kerbieAction = null,
  onKerbieClosed = () => {},
}: {
  policy: PolicyDetail;
  today: string;
  /** The change a top-up's Stripe return names (?change=) */
  returnedChange?: string | null;
  /** Pay to renew's Stripe return names its session (?renewal=, 6.3e) */
  returnedRenewal?: string | null;
  /** A change Kerbie proposed, to pay for here (?kerbie=, 7.5 decision 10) */
  kerbieAction?: string | null;
  onKerbieClosed?: () => void;
}) {
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const toast = useToast();
  const router = useRouter();
  const canChange = policy.changes.eligible;
  const { owed, cancellation } = policy.changes;
  const returned =
    returnedChange && policy.changes.latest?.id === returnedChange ? policy.changes.latest : null;

  function applied(title: string = POLICY_UPDATED) {
    setDialog(null);
    toast({ tone: "success", title });
    void router.invalidate();
  }

  // Review renewal and Pay to renew (6.3e)
  const { renewal } = policy;
  const [reviewing, setReviewing] = useState(false);
  const [payment, setPayment] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [payRefusal, setPayRefusal] = useState<string | null>(null);
  // The page's figures are reloaded before the dialog closes, so reopening it shows what was saved
  async function renewalSaved(title: string) {
    // sync: resolves once the loader has the new figures, not just once it's been asked again
    await router.invalidate({ sync: true });
    setReviewing(false);
    toast({ tone: "success", title });
  }
  async function payToRenew() {
    setPaying(true);
    setPayRefusal(null);
    try {
      const { payMyRenewalFn } = await import("#/features/renewals/server");
      const answer = await payMyRenewalFn({ data: { input: { reference: policy.reference } } });
      if (answer.ok) setPayment(answer.data.clientSecret);
      else setPayRefusal(answer.error.message);
    } finally {
      setPaying(false);
    }
  }
  // Back from Pay to renew: write next year's policy if Stripe has it paid, then show it
  useEffect(() => {
    if (!returnedRenewal) return;
    let current = true;
    void import("#/features/renewals/server")
      .then(({ checkMyRenewalFn }) => checkMyRenewalFn({ data: { sessionId: returnedRenewal } }))
      .then(() => current && void router.invalidate())
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [returnedRenewal, router]);

  const [keeping, setKeeping] = useState(false);
  async function keepPolicy() {
    if (!cancellation) return;
    setKeeping(true);
    try {
      const { keepMyPolicyFn } = await import("#/features/policy-changes/server");
      const answer = await keepMyPolicyFn({
        data: { input: { changeId: cancellation.changeId }, idempotencyKey: crypto.randomUUID() },
      });
      if (answer.ok) toast({ tone: "success", title: KEPT_TOAST });
      await router.invalidate();
    } finally {
      setKeeping(false);
    }
  }

  // A top-up left unpaid blocks other changes until it's cancelled or Stripe expires it (decision 7)
  const waiting =
    policy.changes.latest?.status === "awaiting_payment" ? policy.changes.latest : null;
  const [cancelling, setCancelling] = useState(false);
  // Whether Stripe has it paid: the webhook may be late (or, on a preview, never come), so the
  // page asks on load and applies it when it is (decision 7). Until then nothing is said.
  const [unpaid, setUnpaid] = useState(false);
  const waitingId = waiting?.id ?? null;
  useEffect(() => {
    if (!waitingId) return;
    let current = true;
    setUnpaid(false);
    void import("#/features/policy-changes/server")
      .then(({ checkMyTopUpFn }) => checkMyTopUpFn({ data: { changeId: waitingId } }))
      .then(({ status }) => {
        if (!current) return;
        if (status === "awaiting_payment") setUnpaid(true);
        else void router.invalidate();
      })
      .catch(() => current && setUnpaid(true));
    return () => {
      current = false;
    };
  }, [waitingId, router]);
  async function cancelWaiting() {
    if (!waiting) return;
    setCancelling(true);
    try {
      // Loaded on click, so the page itself doesn't carry the change dialogs' server code
      const { abandonMyPolicyChangeFn } = await import("#/features/policy-changes/server");
      await abandonMyPolicyChangeFn({ data: { input: { changeId: waiting.id } } });
      await router.invalidate();
    } finally {
      setCancelling(false);
    }
  }

  // Back from paying a top-up: the toast once it's applied
  const toasted = useRef(false);
  useEffect(() => {
    if (returned?.status === "applied" && !toasted.current) {
      toasted.current = true;
      toast({ tone: "success", title: POLICY_UPDATED });
    }
  }, [returned?.status, toast]);
  const status = rowStatus(policy, today);
  const documents = policyDocuments(policy, today);
  const excess = excessParts(policy);
  const { car, home } = policy;
  const reference = home
    ? `${policy.reference} · ${propertyTypeLabel(home.propertyType)}, ${home.postcode}`
    : car
      ? `${policy.reference} · ${car.variant}, ${car.year}`
      : policy.reference;

  return (
    <>
      {returned?.status === "failed" ? (
        <Alert tone="warning" className="pd__notice">
          <p>{REFUNDED_AFTER_CHANGE}</p>
        </Alert>
      ) : null}
      {waiting && unpaid && !returned ? (
        <Alert
          tone="info"
          className="pd__notice"
          action={
            <Button
              variant="ghost"
              size="sm"
              loading={cancelling}
              onClick={() => void cancelWaiting()}
            >
              Cancel this change
            </Button>
          }
        >
          <p>You started a change and haven't paid for it yet.</p>
        </Alert>
      ) : null}
      {returned?.status === "awaiting_payment" ? (
        <Alert tone="info" className="pd__notice">
          <p>We’re confirming your payment. Refresh the page in a moment to see your change.</p>
        </Alert>
      ) : null}
      <div className="pd__head">
        <Link to="/account/policies" className="pd__back">
          <Icon name="arrow-left" size={16} />
          All policies
        </Link>
        <div className="pd__title-row">
          <div className="pd__title-block">
            <div className="pd__tags">
              {car?.registration ? <span className="kb-plate">{car.registration}</span> : null}
              <Badge tone={status.tone} dot>
                {status.label}
              </Badge>
            </div>
            <h1 className="account__title">{insuredName(policy)}</h1>
            <p className="pd__reference">{reference}</p>
          </div>
          <div className="pd__head-actions">
            {documents.includes("certificate") ? (
              <a
                href={documentHref(policy.reference, "certificate")}
                download={documentFilename(policy.reference, "certificate")}
                className="kb-btn kb-btn--secondary kb-btn--md pd__certificate"
              >
                <Icon name="download" size={16} />
                <span>Certificate</span>
              </a>
            ) : null}
            {policy.claim.eligible ? (
              // A full load: the claim steps read the draft fresh (6.4)
              <a
                href={`/account/claims/new?policy=${policy.reference}`}
                className="kb-btn kb-btn--primary kb-btn--md"
              >
                <span>Start a claim</span>
              </a>
            ) : null}
          </div>
        </div>
      </div>

      <div className="pd__stats">
        <Stat label="Cover" value={tierName(policy.coverLevel)} />
        <Stat
          label="Excess"
          info={
            <Tooltip content={excess.parts}>
              <Icon name="info" size={14} label="What makes up the excess" />
            </Tooltip>
          }
          value={excess.total}
        />
        {policy.plan.kind === "monthly" ? (
          <Stat
            label="Per month"
            value={formatPounds(policy.plan.instalmentPence)}
            sub={policy.plan.shared ? "Car and home together" : null}
          />
        ) : (
          <Stat label="A year" value={formatPounds(policy.annualTotalPence)} sub="Including IPT" />
        )}
        {cancellation ? (
          <Stat label="Ends" value={longDay(cancellation.endsOn)} tone="warning">
            <Button
              variant="secondary"
              size="sm"
              className="pd__stat-action"
              loading={keeping}
              onClick={() => void keepPolicy()}
            >
              Keep my policy
            </Button>
          </Stat>
        ) : renewal?.stage === "renewed" ? (
          <Stat label="Renewed" value={`Starts ${longDay(renewal.startsOn)}`}>
            <Link
              to="/account/policies/$reference"
              params={{ reference: renewal.reference }}
              className="pd__stat-link"
            >
              See next year’s policy
            </Link>
          </Stat>
        ) : renewal?.stage === "needs_payment" ? (
          <Stat label="Ends" value={longDay(renewal.endsOn)} tone="warning">
            <p className="pd__stat-sub">{PAYMENT_FAILED_LINE}</p>
            <Button
              variant="secondary"
              size="sm"
              className="pd__stat-action"
              loading={paying}
              onClick={() => void payToRenew()}
            >
              Pay to renew
            </Button>
            {payRefusal ? <p className="pd__stat-sub">{payRefusal}</p> : null}
          </Stat>
        ) : (
          <DatesStat policy={policy} today={today} />
        )}
      </div>

      {policy.changes.review ? (
        <WaitingChangeCard
          review={policy.changes.review}
          reference={policy.reference}
          onApplied={() => applied()}
        />
      ) : null}

      {cancellation ? (
        <section className="pd__changes" aria-labelledby="changes-title">
          <h2 id="changes-title" className="pd__section-title">
            Make a change
          </h2>
          <p className="pd__changes-note">{endsLine(longDay(cancellation.endsOn))}</p>
        </section>
      ) : canChange || owed ? (
        <MakeAChange
          product={policy.product}
          cancelOnly={owed}
          onOpen={setDialog}
          onReview={
            renewal?.stage === "early" || renewal?.stage === "offered"
              ? () => setReviewing(true)
              : null
          }
        />
      ) : null}

      <div className="pd__details">
        <div className="pd__column">
          {car ? <Drivers policy={policy} canChange={canChange} onOpen={setDialog} /> : null}
          {home ? <YourHome home={home} /> : null}
          <YourReviewCard
            reference={policy.reference}
            review={policy.review}
            shownAs={shownAs(policy.policyholder.firstName, policy.policyholder.lastName)}
          />
        </div>
        <Card padding="md" as="section" className="pd__card" aria-labelledby="documents-title">
          <h2 id="documents-title" className="pd__card-title">
            Documents
          </h2>
          <DocumentList
            reference={policy.reference}
            kinds={documents}
            boughtOn={policy.boughtOn}
            expiredOn={policy.endsOn < today ? policy.endsOn : null}
          />
        </Card>
      </div>

      {(canChange || (owed && dialog?.kind === "cancellation")) && dialog ? (
        <Suspense fallback={null}>
          <ChangeDialogs
            dialog={dialog}
            today={today}
            policy={policy}
            onClose={() => setDialog(null)}
            onApplied={applied}
          />
        </Suspense>
      ) : null}
      {reviewing && (renewal?.stage === "early" || renewal?.stage === "offered") ? (
        <Suspense fallback={null}>
          <ReviewRenewalDialog
            policy={policy}
            renewal={renewal}
            onClose={() => setReviewing(false)}
            onSaved={renewalSaved}
          />
        </Suspense>
      ) : null}
      {payment ? (
        <Suspense fallback={null}>
          <PayToRenewDialog clientSecret={payment} onClose={() => setPayment(null)} />
        </Suspense>
      ) : null}
      {kerbieAction ? (
        <Suspense fallback={null}>
          <KerbieActionDialog actionId={kerbieAction} onClose={onKerbieClosed} />
        </Suspense>
      ) : null}
    </>
  );
}

const CAR_CHANGE_CARDS = [
  { kind: "car_replaced", icon: "car", title: "Change car", line: "A new car on this policy" },
  {
    kind: "driver_added",
    icon: "user-plus",
    title: "Add a driver",
    line: "Someone else who drives the car",
  },
  {
    kind: "address",
    icon: "map-pin",
    title: "Change address",
    line: "Where the car is kept overnight",
  },
  { kind: "cover", icon: "shield", title: "Change cover", line: "Your cover, extras and excess" },
] as const;

/** Cancel policy (6.3d): the car's fifth card, the home's fourth */
const CANCEL_CARD = {
  kind: "cancellation",
  icon: "x-circle",
  title: "Cancel policy",
  line: "End your cover",
} as const;

/** Review renewal (6.3e): before Cancel policy on both products, as Figma 183:3507 draws it */
const REVIEW_CARD = {
  icon: "refresh",
  title: "Review renewal",
  line: "Next year’s price and auto-renew",
} as const;

/** A home's own cards (6.3c, Figma 282:4089) */
const HOME_CHANGE_CARDS = [
  { kind: "cover", icon: "shield", title: "Change cover", line: "Cover level and add-ons" },
  {
    kind: "home_contents",
    icon: "house",
    title: "Update contents",
    line: "What your belongings are worth",
  },
  { kind: "home_security", icon: "lock", title: "Update security", line: "Locks and alarms" },
] as const;

/**
 * Figma's "Make a change" grid: a car's four changes (6.3b, 6.3c) or a home's three (6.3c), then
 * Cancel policy (6.3d); only Cancel policy while a payment is owed
 */
function MakeAChange({
  product,
  cancelOnly,
  onOpen,
  onReview,
}: {
  product: string;
  cancelOnly: boolean;
  onOpen: (dialog: OpenDialog) => void;
  /** Opens Review renewal, when there's a renewal to review (6.3e) */
  onReview: (() => void) | null;
}) {
  const own = product === "home" ? HOME_CHANGE_CARDS : CAR_CHANGE_CARDS;
  const cards = cancelOnly ? [CANCEL_CARD] : [...own, CANCEL_CARD];
  return (
    <section className="pd__changes" aria-labelledby="changes-title">
      <h2 id="changes-title" className="pd__section-title">
        Make a change
      </h2>
      <div className="pd__change-grid">
        {cards.map((card) => (
          <Fragment key={card.kind}>
            {card.kind === "cancellation" && onReview ? (
              <button type="button" className="pd__change" onClick={onReview}>
                <Icon name={REVIEW_CARD.icon} size={20} />
                <span className="pd__change-title">{REVIEW_CARD.title}</span>
                <span className="pd__change-line">{REVIEW_CARD.line}</span>
              </button>
            ) : null}
            <button
              type="button"
              className="pd__change"
              onClick={() => onOpen({ kind: card.kind })}
            >
              <Icon name={card.icon} size={20} />
              <span className="pd__change-title">{card.title}</span>
              <span className="pd__change-line">{card.line}</span>
            </button>
          </Fragment>
        ))}
      </div>
    </section>
  );
}

function Stat({
  label,
  value,
  info = null,
  sub = null,
  tone,
  children,
}: {
  label: string;
  value: string;
  info?: ReactNode;
  sub?: string | null;
  tone?: "warning";
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <Card padding="md" className="pd__stat">
      <div role="group" aria-labelledby={id}>
        <div className="pd__stat-head">
          <p id={id} className="pd__stat-label">
            {label}
          </p>
          {info}
        </div>
        <p
          className={
            tone === "warning" ? "pd__stat-value pd__stat-value--warning" : "pd__stat-value"
          }
        >
          {value}
        </p>
        {sub ? <p className="pd__stat-sub">{sub}</p> : null}
        {children}
      </div>
    </Card>
  );
}

/** Renewal, or why there isn't one (6.2, decision 4) */
function DatesStat({ policy, today }: { policy: PolicyDetail; today: string }) {
  if (policy.status === "cancelled") {
    return <Stat label="Cancelled" value={longDay(policy.cancelledOn ?? policy.endsOn)} />;
  }
  if (policy.endsOn < today) return <Stat label="Ended" value={longDay(policy.endsOn)} />;
  if (policy.status === "lapsed") {
    return (
      <Stat label="Status" value="Lapsed" tone="warning">
        <p className="pd__stat-sub">
          Your payment didn’t go through. Update your card to restart your cover.
        </p>
        {policy.plan.kind === "monthly" ? (
          // A full page load, never a preload: /account/billing makes a Stripe portal session
          // each time it loads (5.6b, decision 9)
          <Link to="/account/billing" reloadDocument className="pd__stat-link">
            Manage payments
          </Link>
        ) : null}
      </Stat>
    );
  }
  // Next year's policy says whose year it follows, and links back (6.3e, Damion chose B)
  const previous = policy.renewalOf ? (
    <>
      <p className="pd__stat-sub">Follows {policy.renewalOf.reference}</p>
      <Link
        to="/account/policies/$reference"
        params={{ reference: policy.renewalOf.reference }}
        className="pd__stat-link"
      >
        {policy.startsOn > today ? "This year’s policy" : "Last year’s policy"}
      </Link>
    </>
  ) : null;
  if (policy.startsOn > today) {
    return (
      <Stat label="Starts" value={longDay(policy.startsOn)}>
        {previous}
      </Stat>
    );
  }
  return (
    <Stat label="Renews" value={longDay(dayAfter(policy.endsOn))}>
      {previous}
    </Stat>
  );
}

const initials = (driver: { firstName: string; lastName: string }) =>
  `${driver.firstName.charAt(0)}${driver.lastName.charAt(0)}`.toUpperCase();

/** A car policy holds the main driver and up to 4 named drivers (6.3b, decision 12) */
const NAMED_DRIVER_LIMIT = 4;

function Drivers({
  policy,
  canChange,
  onOpen,
}: {
  policy: PolicyDetail;
  canChange: boolean;
  onOpen: (dialog: OpenDialog) => void;
}) {
  const named = policy.drivers.filter((d) => !d.isMain).length;
  return (
    <Card padding="md" as="section" className="pd__card" aria-labelledby="drivers-title">
      <div className="pd__card-head">
        <h2 id="drivers-title" className="pd__card-title">
          Drivers
        </h2>
        {canChange && named < NAMED_DRIVER_LIMIT ? (
          <Button
            variant="ghost"
            size="sm"
            iconLeft="plus"
            onClick={() => onOpen({ kind: "driver_added" })}
          >
            Add
          </Button>
        ) : null}
      </div>
      <ul className="pd__list">
        {policy.drivers.map((driver) => (
          <li key={driver.id} className="pd__driver">
            <span className="pd__avatar" aria-hidden="true">
              {initials(driver)}
            </span>
            <div className="pd__driver-text">
              <p className="pd__driver-name">{fullName(driver)}</p>
              <p className="pd__driver-meta">{driverLine(driver)}</p>
            </div>
            {canChange && !driver.isMain ? (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${fullName(driver)}`}
                onClick={() =>
                  onOpen({ kind: "driver_removed", driverId: driver.id, name: fullName(driver) })
                }
              >
                Remove
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function YourHome({ home }: { home: NonNullable<PolicyDetail["home"]> }) {
  const rows: [string, string][] = [
    ["Rebuild cost", wholePounds(home.rebuildCostPence)],
    ["Contents", wholePounds(home.contentsValuePence)],
    ...(home.valuablesPence != null
      ? [["Valuables", wholePounds(home.valuablesPence)] as [string, string]]
      : []),
    ["Bedrooms", String(home.bedrooms)],
    ["Year built", String(home.yearBuilt)],
  ];
  return (
    <Card padding="md" as="section" className="pd__card" aria-labelledby="home-title">
      <h2 id="home-title" className="pd__card-title">
        Your home
      </h2>
      <dl className="pd__facts">
        {rows.map(([label, value]) => (
          <div key={label} className="pd__fact">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
