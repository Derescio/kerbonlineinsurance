import { useId, useState, type MouseEvent } from "react";

import type { AuditRow, AuditSearch } from "../types";
import { describeChange, formatAuditTime, recordLabel } from "./format";
import { auditHref, withFilters } from "./search";

// One audit row (6.8c, decision 5; frames 349:12471 and 349:13132): a table row on a wide screen,
// a card on a phone. The actor and the record are links that filter by them.

export function AuditRowItem({
  row,
  search,
  onNavigate,
}: {
  row: AuditRow;
  search: AuditSearch;
  onNavigate: (search: AuditSearch) => void;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();

  const link = (to: AuditSearch, label: string) => (
    <a
      href={auditHref(to)}
      className="audit-link"
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        e.preventDefault();
        onNavigate(to);
      }}
    >
      {label}
    </a>
  );

  const details = [
    ...Object.entries(row.changes ?? {}).map(([field, value]) => describeChange(field, value)),
    ...(row.reason ? [`Reason ${row.reason}`] : []),
    ...(row.requestId ? [`Request ${row.requestId}`] : []),
  ];

  return (
    <>
      <tr className="audit-row">
        <td className="audit-row__time">
          <span>{formatAuditTime(row.createdAt)}</span>
          <span className="audit-row__id">#{row.id}</span>
        </td>
        <td className="audit-row__who">
          {row.actor.userId === null
            ? row.actor.label
            : link(withFilters(search, { person: row.actor.userId }), row.actor.label)}
          {row.roleLabel && <span className="audit-row__role">{row.roleLabel}</span>}
        </td>
        <td className="audit-row__what">
          <span>{row.description}</span>
          <code className="audit-row__action">{row.action}</code>
        </td>
        <td className="audit-row__record">
          {link(
            withFilters(search, { type: row.entityType, id: row.entityId }),
            recordLabel(row.entityType, row.entityId),
          )}
          <button
            type="button"
            className="audit-row__toggle"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide details" : "Show details"}
          </button>
        </td>
      </tr>
      {open && (
        <tr className="audit-row__details-row">
          <td colSpan={4}>
            <ul id={detailsId} className="audit-row__details">
              {details.length === 0 ? (
                <li>No details recorded.</li>
              ) : (
                details.map((line, i) => <li key={i}>{line}</li>)
              )}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
