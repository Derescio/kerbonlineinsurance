import { useCallback, useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Alert } from "#/components/feedback/Alert";
import { useToast } from "#/components/feedback/Toaster";
import { ConfirmDialog } from "#/features/auth/two-factor/ConfirmDialog";
import { tierName } from "#/features/quote/labels";
import { formatPounds } from "#/features/rating/money";
import { REASON_LABELS } from "#/features/rating/reason-copy";

import { ageLabel, longDay, longTime } from "../claims/dates";
import { ApproveDialog, DeclineDialog, type Failure } from "./ReferralDialogs";
import { productName, referralHref } from "./search";
import {
  HELD_COVER_STAFF,
  REFERRAL_DECIDED,
  type BusinessRisk,
  type CarRisk,
  type HomeRisk,
  type ReferralActions,
  type ReferralHistoryEntry,
  type ReferralView,
} from "./types";
import { useReferralWrite } from "./use-referral-write";
import "../claims/claims-console.css";
import "./referrals-console.css";

// A referral in the staff console (6.11, decisions 7–12; frames 370:25256 to 370:28090). Shared UI:
// the route passes the referral and the server calls in, and re-reads the page through onChanged.

export interface ReferralPageProps {
  referral: ReferralView;
  actions: ReferralActions;
  now: number;
  /** Re-reads the referral and the nav badge */
  onChanged: () => void;
}

type Open = "approve" | "decline" | null;

const words = (s: string) => s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const wholePounds = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});
const pounds = (pence: number) => wholePounds.format(pence / 100);

function statusLine(
  referral: ReferralView,
  now: number,
): { tone: "warning" | "success" | "danger"; text: string } {
  if (referral.outcome === "referred") {
    const age = ageLabel(referral.referredAt, now);
    return {
      tone: "warning",
      text:
        age === "today"
          ? "Waiting since today"
          : age === "yesterday"
            ? "Waiting 1 day"
            : `Waiting ${age}`,
    };
  }
  if (referral.outcome === "quoted") {
    const loading = referral.price?.loadingPercent;
    return { tone: "success", text: loading ? `Approved +${loading}%` : "Approved" };
  }
  return { tone: "danger", text: "Declined" };
}

export function ReferralPage({ referral, actions, now, onChanged }: ReferralPageProps) {
  const toast = useToast();
  const title = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState<Open>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const [decided, setDecided] = useState(false);
  const [confirm, setConfirm] = useState<{ retry: () => void } | null>(null);
  const confirmFresh = useCallback((retry: () => void) => setConfirm({ retry }), []);
  const write = useReferralWrite(
    `referral:${referral.quoteItemId}:${open ?? "page"}`,
    confirmFresh,
  );
  const waiting = referral.outcome === "referred" && !referral.heldCover;
  const status = statusLine(referral, now);
  const heading = `${referral.quoteReference} · ${productName(referral.product)}`;

  function close() {
    setOpen(null);
    setFailure(null);
  }
  const showDecided = useCallback(() => {
    setOpen(null);
    setFailure(null);
    setDecided(true);
  }, []);
  const handlers = (toastTitle: (total: number | null) => string) => ({
    done: (data: { totalPence: number | null }) => {
      close();
      toast({ tone: "success", title: toastTitle(data.totalPence) });
      onChanged();
      requestAnimationFrame(() => title.current?.focus());
    },
    decided: showDecided,
    refused: (error: { message: string; fields: Record<string, string> }) =>
      setFailure({ message: error.message, fields: error.fields }),
  });

  return (
    <article className="claim-staff referral" aria-labelledby="referral-title">
      <a href="/staff/referrals" className="claim-staff__back">
        ← Referrals
      </a>
      <h1 id="referral-title" className="claims-queue__title" ref={title} tabIndex={-1}>
        {heading}
      </h1>
      {decided && (
        <Alert
          tone="warning"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setDecided(false);
                onChanged();
              }}
            >
              Reload
            </Button>
          }
        >
          <p className="claim-staff__alert-text">{REFERRAL_DECIDED}</p>
        </Alert>
      )}
      {referral.heldCover && (
        <Alert tone="info">
          <p className="claim-staff__alert-text">{HELD_COVER_STAFF}</p>
        </Alert>
      )}
      <div className="claim-staff__summary">
        <Badge tone={status.tone}>{status.text}</Badge>
        <p className="claim-staff__lead">{referral.riskLine}</p>
        <p className="claims-queue__muted">{`Referred ${longTime(referral.referredAt)}`}</p>
      </div>
      {waiting && (
        <section className="claim-staff__actions" aria-label="Referral actions">
          <Button onClick={() => setOpen("approve")}>Approve</Button>
          <Button variant="secondary" onClick={() => setOpen("decline")}>
            Decline
          </Button>
        </section>
      )}

      <div className="claim-staff__grid">
        <div className="claim-staff__main">
          <section className="claim-staff__card" aria-labelledby="referral-why">
            <h2 id="referral-why" className="claim-staff__h2">
              Why it was referred
            </h2>
            <p className="claim-staff__strong">{referral.staffReason}</p>
            <p className="claims-queue__muted">{REASON_LABELS[referral.reasonCode]}</p>
          </section>
          {referral.risk?.kind === "car" && <CarCards risk={referral.risk} />}
          {referral.risk?.kind === "home" && (
            <HomeCard risk={referral.risk} line={referral.riskLine} />
          )}
          {referral.risk?.kind === "business" && <BusinessCard risk={referral.risk} />}
          <PriceCard referral={referral} />
        </div>
        <div className="claim-staff__side">
          <section className="claim-staff__card" aria-labelledby="referral-customer">
            <h2 id="referral-customer" className="claim-staff__h2">
              Customer
            </h2>
            <p className="claim-staff__strong">{referral.customer.name}</p>
            <p>{referral.customer.email}</p>
            {referral.customer.mobile && <p>{referral.customer.mobile}</p>}
            <p className="claims-queue__muted">{`Cover from ${longDay(referral.startDate)}`}</p>
          </section>
          {referral.sibling && (
            <section className="claim-staff__card" aria-labelledby="referral-bundle">
              <h2 id="referral-bundle" className="claim-staff__h2">
                Bundle
              </h2>
              <p>Also on this quote:</p>
              <p className="claim-staff__strong">
                <a href={referralHref(referral.quoteReference, referral.sibling.product)}>
                  {`${productName(referral.sibling.product)} · ${referral.sibling.riskLine}`}
                </a>
              </p>
              <Badge
                tone={
                  referral.sibling.outcome === "referred"
                    ? "warning"
                    : referral.sibling.outcome === "quoted"
                      ? "success"
                      : "danger"
                }
              >
                {referral.sibling.outcome === "referred"
                  ? "Waiting"
                  : referral.sibling.outcome === "quoted"
                    ? "Approved"
                    : "Declined"}
              </Badge>
              <p className="claims-queue__muted">
                The customer hears once both items are decided. If one is declined, the bundle
                discount goes.
              </p>
            </section>
          )}
          <HistoryCard history={referral.history} />
        </div>
      </div>

      {open === "approve" && (
        <ApproveDialog
          open
          referral={referral}
          busy={write.busy}
          failure={failure}
          preview={actions.preview}
          onCancel={close}
          onConfirm={(loadingPercent, note) =>
            void write.run(
              (key) =>
                actions.decide(
                  {
                    decision: "approve",
                    quoteItemId: referral.quoteItemId,
                    loadingPercent,
                    ...(note ? { note } : {}),
                  },
                  key,
                ),
              handlers((total) =>
                total === null
                  ? `${referral.quoteReference} approved.`
                  : `${referral.quoteReference} approved at ${formatPounds(total)}.`,
              ),
            )
          }
        />
      )}
      {open === "decline" && (
        <DeclineDialog
          open
          referral={referral}
          busy={write.busy}
          failure={failure}
          onCancel={close}
          onConfirm={(reasonCode, note) =>
            void write.run(
              (key) =>
                actions.decide(
                  {
                    decision: "decline",
                    quoteItemId: referral.quoteItemId,
                    reasonCode,
                    ...(note ? { note } : {}),
                  },
                  key,
                ),
              handlers(() => `${referral.quoteReference} declined.`),
            )
          }
        />
      )}
      <ConfirmDialog
        open={confirm !== null}
        description="Enter the 6-digit code from your authenticator app to decide this referral."
        onCancel={() => setConfirm(null)}
        onConfirmed={() => {
          const retry = confirm?.retry;
          setConfirm(null);
          retry?.();
        }}
      />
    </article>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <p className="claim-staff__row">
      <span>{label}</span>
      <span>{value}</span>
    </p>
  );
}

function CarCards({ risk }: { risk: CarRisk }) {
  return (
    <>
      <section className="claim-staff__card" aria-labelledby="referral-car">
        <h2 id="referral-car" className="claim-staff__h2">
          The car
        </h2>
        <p className="claim-staff__strong">{`${risk.make} ${risk.model}`}</p>
        {risk.registration && <p className="claim-staff__mono">{risk.registration}</p>}
        <Row label="Year and fuel" value={`${risk.year} · ${words(risk.fuelType)}`} />
        <Row label="Value" value={pounds(risk.valuePence)} />
        <Row label="Insurance group" value={`Group ${risk.insuranceGroup}`} />
        <Row
          label="Use"
          value={`${risk.annualMileage.toLocaleString("en-GB")} miles · ${words(risk.usage)} · ${words(risk.overnightLocation)}`}
        />
      </section>
      <section className="claim-staff__card" aria-labelledby="referral-drivers">
        <h2 id="referral-drivers" className="claim-staff__h2">
          Drivers
        </h2>
        <ul className="referral__drivers">
          {risk.drivers.map((d) => (
            <li key={`${d.name}-${d.isMain}`}>
              <p className="claim-staff__strong">{d.name}</p>
              <p>
                {[
                  d.isMain ? "Main driver" : words(d.relationship ?? "named driver"),
                  String(d.age),
                  d.licenceYears === 1 ? "1 year’s licence" : `${d.licenceYears} years’ licence`,
                  d.pastClaims === 0
                    ? "No claims"
                    : `${d.pastClaims} past ${d.pastClaims === 1 ? "claim" : "claims"}`,
                ].join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function HomeCard({ risk, line }: { risk: HomeRisk; line: string }) {
  return (
    <section className="claim-staff__card" aria-labelledby="referral-home">
      <h2 id="referral-home" className="claim-staff__h2">
        The home
      </h2>
      <p className="claim-staff__strong">{line}</p>
      <Row label="Built" value={String(risk.yearBuilt)} />
      <Row label="Rebuild cost" value={pounds(risk.rebuildCostPence)} />
      <Row label="Contents" value={pounds(risk.contentsValuePence)} />
      <Row
        label="Security"
        value={`${risk.hasAlarm ? "Alarm" : "No alarm"} · ${words(risk.lockType)} locks`}
      />
      <Row label="Past claims" value={String(risk.pastClaims)} />
    </section>
  );
}

function BusinessCard({ risk }: { risk: BusinessRisk }) {
  return (
    <section className="claim-staff__card" aria-labelledby="referral-business">
      <h2 id="referral-business" className="claim-staff__h2">
        The business
      </h2>
      <Row label="Trade" value={words(risk.tradeClass)} />
      <Row label="Turnover" value={pounds(risk.turnoverPence)} />
      <Row label="Employees" value={String(risk.employees)} />
      {risk.coverSections.length > 0 && (
        <Row label="Cover sections" value={risk.coverSections.map(words).join(", ")} />
      )}
    </section>
  );
}

function PriceCard({ referral }: { referral: ReferralView }) {
  const price = referral.price;
  return (
    <section className="claim-staff__card" aria-labelledby="referral-price">
      <h2 id="referral-price" className="claim-staff__h2">
        The price
      </h2>
      {price ? (
        <>
          <div className="claim-staff__sums">
            <Row
              label={`Premium (${tierName(price.coverLevel)})`}
              value={formatPounds(price.premiumPence)}
            />
            {price.loadingPercent ? (
              <p className="claims-queue__muted">{`Underwriter loading +${price.loadingPercent}%`}</p>
            ) : null}
            {price.addons.map((a) => (
              <Row key={a.addon} label={words(a.addon)} value={formatPounds(a.pricePence)} />
            ))}
            {price.savingPence > 0 && (
              <Row
                label={price.savingLabel ?? "Saving"}
                value={`−${formatPounds(price.savingPence)}`}
              />
            )}
            <Row label="Insurance Premium Tax" value={formatPounds(price.iptPence)} />
            {price.feePence > 0 && <Row label="Fee" value={formatPounds(price.feePence)} />}
            <p className="claim-staff__row claim-staff__payout-row">
              <span>Total a year</span>
              <span className="claim-staff__strong">{formatPounds(price.totalPence)}</span>
            </p>
          </div>
          <p className="claims-queue__muted">{`Rating version ${price.ratingVersion}`}</p>
        </>
      ) : (
        <p className="claims-queue__muted">No price: the quote was declined.</p>
      )}
    </section>
  );
}

function historyText(h: ReferralHistoryEntry): string {
  if (h.by === "rater") {
    return h.outcome === "referred"
      ? `Referred by the rater · ${h.reasonCode ? REASON_LABELS[h.reasonCode] : "a rule"}`
      : `Priced by the rater`;
  }
  const who = `${h.by.name} (${h.by.code})`;
  if (h.outcome === "quoted") {
    return h.loadingPercent ? `Approved by ${who} · +${h.loadingPercent}%` : `Approved by ${who}`;
  }
  return h.reasonCode
    ? `Declined by ${who} · ${REASON_LABELS[h.reasonCode]}`
    : `Declined by ${who}`;
}

export function HistoryCard({ history }: { history: ReferralHistoryEntry[] }) {
  return (
    <section className="claim-staff__card" aria-labelledby="referral-history">
      <h2 id="referral-history" className="claim-staff__h2">
        History
      </h2>
      {history.length === 0 ? (
        <p className="claims-queue__muted">No decisions yet.</p>
      ) : (
        <ol className="claim-staff__timeline">
          {history.map((h, i) => {
            const internal = h.by !== "rater" && (h.outcome === "declined" || h.note !== null);
            return (
              <li
                key={i}
                className={`claim-staff__entry${internal ? " claim-staff__entry--internal" : ""}`}
              >
                <p className="claims-queue__muted">{longTime(h.at)}</p>
                <p className="claim-staff__strong">{historyText(h)}</p>
                {h.note && <p className="claim-staff__text">{h.note}</p>}
                {internal && <span className="claim-staff__internal">Internal</span>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
