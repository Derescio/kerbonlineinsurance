import { useState } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";

import type {
  AuditActions,
  AuditLastCheck,
  AuditPage,
  AuditPerson,
  AuditSearch,
  VerifyOutcome,
} from "../types";
import { AuditFilters } from "./AuditFilters";
import { AuditRowItem } from "./AuditRowItem";
import { lastCheckLine, verifyMessage } from "./format";
import { chipsOf, filtersOf, hasCursor } from "./search";
import "./audit.css";

// The audit log (6.8c; frames 349:12471 to 349:18132). Shared UI: the route passes the page, the
// people and the server calls in, and turns onNavigate into a URL.

export function AuditLog({
  search,
  page,
  people,
  personLabel,
  lastCheck,
  actions,
  onNavigate,
  onChanged,
}: {
  search: AuditSearch;
  page: AuditPage;
  people: AuditPerson[];
  personLabel: AuditPerson | null;
  lastCheck: AuditLastCheck | null;
  actions: AuditActions;
  onNavigate: (search: AuditSearch) => void;
  /** Re-reads the page and the last check */
  onChanged: () => void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [outcome, setOutcome] = useState<VerifyOutcome | null>(null);
  const [failed, setFailed] = useState(false);
  const filters = filtersOf(search);
  const filterCount = chipsOf(search, personLabel).length;

  const verify = async () => {
    setChecking(true);
    setFailed(false);
    try {
      setOutcome(await actions.verify());
      onChanged();
    } catch {
      // A check that didn't run must never look like one that passed
      setOutcome(null);
      setFailed(true);
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="audit" aria-labelledby="audit-title">
      <div className="audit__head">
        <h1 id="audit-title" className="audit__title">
          Audit log
        </h1>
        <Button onClick={() => void verify()} loading={checking} loadingLabel="Checking…">
          Verify chain
        </Button>
      </div>
      <p className="audit__last">{lastCheckLine(lastCheck)}</p>

      {failed && (
        <Alert tone="danger" announce>
          We couldn’t run the check. Try again in a minute.
        </Alert>
      )}

      {outcome && (
        <div className="audit__verify">
          <Alert tone={outcome.ok ? "success" : "danger"} announce>
            {verifyMessage(outcome)}
          </Alert>
          {!outcome.ok && outcome.kind === "chain" && (
            <div>
              <Button variant="secondary" onClick={() => onNavigate({ before: outcome.rowId + 1 })}>
                {`Show row #${outcome.rowId}`}
              </Button>
            </div>
          )}
        </div>
      )}

      <Button
        variant="secondary"
        fullWidth
        className="audit__filters-toggle"
        aria-expanded={filtersOpen}
        onClick={() => setFiltersOpen(!filtersOpen)}
      >
        {`Filters (${filterCount})`}
      </Button>

      <AuditFilters
        search={search}
        people={people}
        personLabel={personLabel}
        findPerson={actions.findPerson}
        open={filtersOpen}
        onNavigate={onNavigate}
      />

      {page.rows.length === 0 ? (
        <div className="audit__empty">
          <p>Nothing matches these filters.</p>
          <div className="audit__empty-actions">
            {filterCount > 0 && (
              <Button variant="secondary" size="sm" onClick={() => onNavigate({})}>
                Clear filters
              </Button>
            )}
            {hasCursor(search) && (
              <Button variant="secondary" size="sm" onClick={() => onNavigate(filters)}>
                Back to newest
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="audit__table-wrap">
          <table className="audit__table" role="table">
            <caption className="kb-sr-only">Audit log rows, newest first</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">
                  Time
                </th>
                <th scope="col" role="columnheader">
                  Person
                </th>
                <th scope="col" role="columnheader">
                  Activity
                </th>
                <th scope="col" role="columnheader">
                  Record
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {page.rows.map((row) => (
                <AuditRowItem key={row.id} row={row} search={search} onNavigate={onNavigate} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {page.rows.length > 0 && (
        <nav className="audit__paging" aria-label="Pages">
          <div>
            {page.newer !== null && (
              <Button
                variant="secondary"
                onClick={() => onNavigate({ ...filters, after: page.newer! })}
              >
                Newer
              </Button>
            )}
          </div>
          <div>
            {hasCursor(search) && (
              <Button variant="ghost" onClick={() => onNavigate(filters)}>
                Back to newest
              </Button>
            )}
          </div>
          <div>
            {page.older !== null && (
              <Button
                variant="secondary"
                onClick={() => onNavigate({ ...filters, before: page.older! })}
              >
                Older
              </Button>
            )}
          </div>
        </nav>
      )}
    </section>
  );
}
