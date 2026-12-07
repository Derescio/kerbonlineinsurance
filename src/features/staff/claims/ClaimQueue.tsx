import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Icon } from "#/components/display/Icon";
import { Select } from "#/components/forms/Select";
import { incidentLabel } from "#/features/claims/incident";
import { statusBadge } from "#/features/claims/status-labels";

import { ageLabel, sentAt } from "./dates";
import { queueHref, STATUS_FILTER_LABELS } from "./search";
import {
  productName,
  CLAIM_STATUS_FILTERS,
  type AssignableHandler,
  type ClaimActions,
  type ClaimOwner,
  type ClaimStatusFilter,
  type StaffClaimCounts,
  type StaffClaimPage,
  type StaffClaimRow,
} from "./types";
import "./claims-console.css";

// The staff claims queue (6.10, decisions 4–7; frames 367:16041 to 367:16990). Shared UI: the route
// passes the first page, the counts and the server calls in.

export interface ClaimQueueProps {
  owner: ClaimOwner;
  status: ClaimStatusFilter;
  counts: StaffClaimCounts;
  first: StaffClaimPage;
  /** Admins only: who the Handler select lists */
  handlers: AssignableHandler[] | null;
  actions: ClaimActions;
  now: number;
}

export function ClaimQueue({
  owner,
  status,
  counts,
  first,
  handlers,
  actions,
  now,
}: ClaimQueueProps) {
  const navigate = useNavigate();
  const [extra, setExtra] = useState<StaffClaimRow[]>([]);
  const [next, setNext] = useState(first.next);
  const [loading, setLoading] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // A refresh replaces the first page; pages loaded with Show more are dropped with it
  useEffect(() => {
    setExtra([]);
    setNext(first.next);
  }, [first]);

  const rows = [...first.rows, ...extra.filter((e) => !first.rows.some((r) => r.id === e.id))];
  const isCode = owner !== "unassigned" && owner !== "mine" && owner !== "all";
  const setCount = (status === "open" ? 0 : 1) + (isCode ? 1 : 0);
  const go = (o: ClaimOwner, s: ClaimStatusFilter) => void navigate({ href: queueHref(o, s) });

  async function showMore() {
    if (!next) return;
    setLoading(true);
    setMoreFailed(false);
    try {
      const page = await actions.loadMore(owner, status, next);
      setExtra((shown) => [...shown, ...page.rows]);
      setNext(page.next);
    } catch {
      setMoreFailed(true);
    } finally {
      setLoading(false);
    }
  }

  const tabs: { key: ClaimOwner; label: string; count: number | null }[] = [
    { key: "unassigned", label: "Unassigned", count: counts.unassigned },
    { key: "mine", label: "Mine", count: counts.mine },
    { key: "all", label: "Everyone", count: null },
  ];
  const currentTab = isCode ? "all" : owner;

  return (
    <section className="claims-queue" aria-labelledby="claims-queue-title">
      <h1 id="claims-queue-title" className="claims-queue__title">
        Claims
      </h1>
      <nav className="claims-queue__tabs" aria-label="Whose claims">
        <ul>
          {tabs.map((tab) => (
            <li key={tab.key}>
              <a
                href={queueHref(tab.key, status)}
                className="claims-queue__tab"
                aria-current={tab.key === currentTab ? "page" : undefined}
              >
                {tab.label}
                {tab.count !== null && <span className="claims-queue__count">{tab.count}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <button
        type="button"
        className="claims-queue__filters-toggle"
        aria-expanded={filtersOpen}
        aria-controls="claims-filters"
        onClick={() => setFiltersOpen((open) => !open)}
      >
        Filters ({setCount})
      </button>
      <div
        id="claims-filters"
        className="claims-queue__filters"
        data-open={filtersOpen ? "true" : undefined}
      >
        <Select
          label="Status"
          value={status}
          options={CLAIM_STATUS_FILTERS.map((s) => ({ value: s, label: STATUS_FILTER_LABELS[s] }))}
          onChange={(e) => go(owner, e.target.value as ClaimStatusFilter)}
        />
        {handlers && (
          <Select
            label="Handler"
            value={isCode ? owner : ""}
            // "Anyone" is a real choice, so a handler filter can be cleared here (preview check)
            options={[
              { value: "", label: "Anyone" },
              ...handlers.map((h) => ({ value: h.code, label: `${h.name} (${h.code})` })),
            ]}
            onChange={(e) => go(e.target.value || (isCode ? "all" : owner), status)}
          />
        )}
        <p className="claims-queue__hint">
          {status === "declined" || status === "settled"
            ? `${STATUS_FILTER_LABELS[status]} claims · Newest first`
            : `${STATUS_FILTER_LABELS[status]} claims · Oldest sent first`}
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="claims-queue__empty">
          {owner === "unassigned" && status === "open" ? (
            <p>No unassigned claims. New claims appear here when customers send them.</p>
          ) : (
            <>
              <p>No claims match these filters.</p>
              <a href="/staff/claims" className="claims-queue__clear">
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
              <th scope="col">Product and policy</th>
              <th scope="col">Customer</th>
              <th scope="col">Status</th>
              <th scope="col">Handler</th>
              <th scope="col">Sent</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <ClaimRow key={row.id} row={row} now={now} />
            ))}
          </tbody>
        </table>
      )}

      {next && (
        <div className="claims-queue__more">
          <Button variant="secondary" onClick={showMore} loading={loading}>
            Show more claims
          </Button>
          {moreFailed && <p role="alert">We couldn’t load more claims. Try again.</p>}
        </div>
      )}
    </section>
  );
}

function ClaimRow({ row, now }: { row: StaffClaimRow; now: number }) {
  const badge = statusBadge(row.status);
  return (
    <tr className="claims-queue__row">
      <td data-label="Reference">
        <a href={`/staff/claims/${row.reference}`} className="claims-queue__ref">
          {row.reference}
        </a>
        {(row.newMessage || row.newFiles) && (
          <span className="claims-queue__flags">
            {row.newMessage && <Badge tone="info">New message</Badge>}
            {row.newFiles && <Badge tone="info">New files</Badge>}
          </span>
        )}
      </td>
      <td data-label="Product and policy">
        <span className="claims-queue__product">
          <Icon
            name={row.product === "car" ? "car" : row.product === "home" ? "house" : "file-text"}
            size={16}
          />
          {`${productName(row.product)} · ${incidentLabel(row.product, row.incidentType)}`}
        </span>
        <span className="claims-queue__muted">{row.policyLine}</span>
      </td>
      <td data-label="Customer">{row.customerName}</td>
      <td data-label="Status">
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </td>
      <td data-label="Handler">{row.handler ? row.handler.name : "Unassigned"}</td>
      <td data-label="Sent">
        <span className="claims-queue__line">{`Sent ${sentAt(row.submittedAt, now)}`}</span>
        <span className="claims-queue__muted">{ageLabel(row.submittedAt, now)}</span>
      </td>
    </tr>
  );
}
