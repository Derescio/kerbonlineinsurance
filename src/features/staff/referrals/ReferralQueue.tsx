import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Icon } from "#/components/display/Icon";
import { Input } from "#/components/forms/Input";
import { Select } from "#/components/forms/Select";
import { tierName } from "#/features/quote/labels";
import { formatPounds } from "#/features/rating/money";
import { REASON_LABELS } from "#/features/rating/reason-copy";
import { ukDateFormat } from "#/lib/uk-date";

import { ageLabel, sentAt } from "../claims/dates";
import {
  changeReferralHref,
  PRODUCT_LABELS,
  productName,
  referralHref,
  referralsHref,
  STATUS_LABELS,
  TYPE_LABELS,
} from "./search";
import {
  REFERRAL_PRODUCT_FILTERS,
  REFERRAL_STATUS_FILTERS,
  REFERRAL_TYPE_FILTERS,
  type ChangeReferralRow,
  type QueuePage,
  type QueueRow,
  type ReferralActions,
  type ReferralProductFilter,
  type ReferralRow,
  type ReferralStatusFilter,
  type ReferralTypeFilter,
} from "./types";
import "../claims/claims-console.css";
import "./referrals-console.css";

// The staff referral queue (6.11, decisions 1–6; frames 370:23620 to 370:25054). Shared UI: the
// route passes the first page, the waiting count and the server calls in.

export interface ReferralQueueProps {
  status: ReferralStatusFilter;
  product: ReferralProductFilter;
  /** The customer name or quote reference searched for; "" for none */
  q?: string;
  /** New quotes, policy changes or both (6.11b, decision 6) */
  type?: ReferralTypeFilter;
  waiting: number;
  first: QueuePage;
  actions: ReferralActions;
  now: number;
}

const DAY = ukDateFormat({ day: "numeric", month: "short", timeZone: "Europe/London" });

export const productIcon = (product: string) =>
  product === "car" ? "car" : product === "home" ? "house" : "file-text";

/** "Approved +15% · Sam Patel · 5 Dec", "Declined · Past claims · Rosa Alvarez · 4 Dec" */
export function decisionLine(decision: NonNullable<ReferralRow["decision"]>): string {
  const what =
    decision.outcome === "quoted"
      ? decision.loadingPercent
        ? `Approved +${decision.loadingPercent}%`
        : "Approved"
      : decision.reasonCode
        ? `Declined · ${REASON_LABELS[decision.reasonCode]}`
        : "Declined";
  return `${what} · ${decision.by.name} · ${DAY.format(decision.at)}`;
}

export function ReferralQueue({
  status,
  product,
  q = "",
  type = "all",
  waiting,
  first,
  actions,
  now,
}: ReferralQueueProps) {
  const navigate = useNavigate();
  const [extra, setExtra] = useState<QueueRow[]>([]);
  const [next, setNext] = useState(first.next);
  const [loading, setLoading] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // A refresh replaces the first page; pages loaded with Show more are dropped with it
  useEffect(() => {
    setExtra([]);
    setNext(first.next);
  }, [first]);

  const rows = [
    ...first.rows,
    ...extra.filter((e) => !first.rows.some((r) => rowKey(r) === rowKey(e))),
  ];
  const setCount = (product === "all" ? 0 : 1) + (type === "all" ? 0 : 1) + (q ? 1 : 0);

  async function showMore() {
    if (!next) return;
    setLoading(true);
    setMoreFailed(false);
    try {
      const page = await actions.loadMore(status, product, next, q, type);
      setExtra((shown) => [...shown, ...page.rows]);
      setNext(page.next);
    } catch {
      setMoreFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="claims-queue referrals-queue" aria-labelledby="referrals-title">
      <h1 id="referrals-title" className="claims-queue__title">
        Referrals
      </h1>
      <nav className="claims-queue__tabs" aria-label="Referral status">
        <ul>
          {REFERRAL_STATUS_FILTERS.map((s) => (
            <li key={s}>
              <a
                href={referralsHref(s, product, q, type)}
                className="claims-queue__tab"
                aria-current={s === status ? "page" : undefined}
              >
                {STATUS_LABELS[s]}
                {s === "waiting" && <span className="claims-queue__count">{waiting}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <button
        type="button"
        className="claims-queue__filters-toggle"
        aria-expanded={filtersOpen}
        aria-controls="referral-filters"
        onClick={() => setFiltersOpen((open) => !open)}
      >
        Filters ({setCount})
      </button>
      <div
        id="referral-filters"
        className="claims-queue__filters"
        data-open={filtersOpen ? "true" : undefined}
      >
        <Select
          label="Product"
          value={product}
          options={REFERRAL_PRODUCT_FILTERS.map((p) => ({ value: p, label: PRODUCT_LABELS[p] }))}
          onChange={(e) =>
            void navigate({
              href: referralsHref(status, e.target.value as ReferralProductFilter, q, type),
            })
          }
        />
        <Select
          label="Type"
          value={type}
          options={REFERRAL_TYPE_FILTERS.map((t) => ({ value: t, label: TYPE_LABELS[t] }))}
          onChange={(e) =>
            void navigate({
              href: referralsHref(status, product, q, e.target.value as ReferralTypeFilter),
            })
          }
        />
        {/* A plain GET form: it searches before the page's scripts load, and keeps the filters */}
        <form
          role="search"
          aria-label="Find a referral"
          action="/staff/referrals"
          method="get"
          className="referrals-queue__search"
        >
          {status !== "waiting" && <input type="hidden" name="status" value={status} />}
          {product !== "all" && <input type="hidden" name="product" value={product} />}
          {type !== "all" && <input type="hidden" name="type" value={type} />}
          <Input
            type="search"
            name="q"
            label="Customer name or reference"
            defaultValue={q}
            maxLength={80}
            placeholder="e.g. Taurrean Allen or KRB-Q-20275"
          />
          {q && (
            <a href={referralsHref(status, product, "", type)} className="claims-queue__clear">
              Clear search
            </a>
          )}
        </form>
        <p className="claims-queue__hint">
          {status === "waiting"
            ? "Waiting referrals · Oldest first"
            : `${STATUS_LABELS[status]} referrals · Newest decision first`}
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="claims-queue__empty">
          {status === "waiting" && product === "all" && type === "all" && !q ? (
            <p>No referrals waiting. Quotes and policy changes the rules refer appear here.</p>
          ) : (
            <>
              <p>No referrals match these filters.</p>
              <a href="/staff/referrals" className="claims-queue__clear">
                Clear filters
              </a>
            </>
          )}
        </div>
      ) : (
        <table className="claims-queue__table">
          <thead>
            <tr>
              <th scope="col">Reference</th>
              <th scope="col">Risk or change</th>
              <th scope="col">Customer</th>
              <th scope="col">Why it was referred</th>
              <th scope="col">Cover and price</th>
              <th scope="col">{status === "waiting" ? "Referred" : "Decision"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) =>
              row.kind === "change" ? (
                <ChangeRow key={rowKey(row)} row={row} now={now} />
              ) : (
                <Row key={rowKey(row)} row={row} now={now} />
              ),
            )}
          </tbody>
        </table>
      )}

      {next && (
        <div className="claims-queue__more">
          <Button variant="secondary" onClick={showMore} loading={loading}>
            Show more referrals
          </Button>
          {moreFailed && <p role="alert">We couldn’t load more referrals. Try again.</p>}
        </div>
      )}
    </section>
  );
}

const rowKey = (row: QueueRow) =>
  row.kind === "change" ? `change:${row.changeId}` : `quote:${row.quoteItemId}`;

/** A referred policy change (6.11b, decision 6; frame 386:19741): its price now → with it */
function ChangeRow({ row, now }: { row: ChangeReferralRow; now: number }) {
  return (
    <tr className="claims-queue__row">
      <td data-label="Reference">
        <a href={changeReferralHref(row.changeId)} className="claims-queue__ref">
          {`${row.policyReference} · ${productName(row.product)}`}
        </a>
        <span className="claims-queue__flags">
          <Badge tone="neutral">Policy change</Badge>
        </span>
      </td>
      <td data-label="Risk or change">
        <span className="claims-queue__product">
          <Icon name={productIcon(row.product)} size={16} />
          {row.summary}
        </span>
      </td>
      <td data-label="Customer">{row.customerName}</td>
      <td data-label="Why it was referred">{row.staffReason}</td>
      <td data-label="Cover and price">
        {row.nowPence !== null && row.afterPence !== null
          ? `${formatPounds(row.nowPence)} → ${formatPounds(row.afterPence)}`
          : "—"}
      </td>
      <td data-label={row.decision ? "Decision" : "Sent"}>
        {row.decision ? (
          <span className="claims-queue__line">{decisionLine(row.decision)}</span>
        ) : (
          <>
            <span className="claims-queue__line">{`Sent ${sentAt(row.sentAt, now)}`}</span>
            <span className="claims-queue__muted">{ageLabel(row.sentAt, now)}</span>
          </>
        )}
      </td>
    </tr>
  );
}

function Row({ row, now }: { row: ReferralRow; now: number }) {
  return (
    <tr className="claims-queue__row">
      <td data-label="Reference">
        <a href={referralHref(row.quoteReference, row.product)} className="claims-queue__ref">
          {`${row.quoteReference} · ${productName(row.product)}`}
        </a>
        {(row.bundle || row.overThirtyDays) && (
          <span className="claims-queue__flags">
            {row.bundle && <Badge tone="info">Bundle</Badge>}
            {row.overThirtyDays && <Badge tone="warning">Over 30 days</Badge>}
          </span>
        )}
      </td>
      <td data-label="Risk or change">
        <span className="claims-queue__product">
          <Icon name={productIcon(row.product)} size={16} />
          {row.riskLine}
        </span>
      </td>
      <td data-label="Customer">{row.customerName}</td>
      <td data-label="Why it was referred">{row.staffReason}</td>
      <td data-label="Cover and price">
        {row.coverLevel && row.pricePence !== null
          ? `${tierName(row.coverLevel)} · ${formatPounds(row.pricePence)}`
          : "—"}
      </td>
      <td data-label={row.decision ? "Decision" : "Referred"}>
        {row.decision ? (
          <span className="claims-queue__line">{decisionLine(row.decision)}</span>
        ) : (
          <>
            <span className="claims-queue__line">{`Referred ${sentAt(row.referredAt, now)}`}</span>
            <span className="claims-queue__muted">{ageLabel(row.referredAt, now)}</span>
          </>
        )}
      </td>
    </tr>
  );
}
