import type { AuditFilters, AuditPerson, AuditSearch } from "../types";
import { cleanFilters } from "./catalog";
import { auditDay, recordTypeLabel, shortId } from "./format";

// The audit page's URL state (6.8c, decision 2). Every filter change drops the paging cursor.

const KEYS = ["person", "action", "type", "id", "from", "to"] as const;

/** The filters alone, without the cursor or empty values */
export function filtersOf(search: AuditSearch): AuditFilters {
  const out: AuditFilters = {};
  for (const key of KEYS) {
    const value = search[key];
    if (value) out[key] = value;
  }
  return out;
}

/** The filters with a change applied, cleaned, and no cursor */
export function withFilters(search: AuditSearch, patch: Partial<AuditFilters>): AuditSearch {
  return cleanFilters({ ...filtersOf(search), ...patch });
}

export function hasCursor(search: AuditSearch): boolean {
  return search.before !== undefined || search.after !== undefined;
}

/** `/admin/audit?…` for a link people can open in a new tab */
export function auditHref(search: AuditSearch): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `/admin/audit?${query}` : "/admin/audit";
}

/** "Priya Shah (H-002)" or "Customer account 51b8a9c0…" */
export function personText(person: AuditPerson | null, userId: string): string {
  if (!person || person.kind === "customer") return `Customer account ${shortId(userId)}`;
  if (person.kind === "staff") return person.label;
  return `${person.label} ${shortId(userId)}`;
}

/** One chip per filter, in the frames' order */
export function chipsOf(
  search: AuditSearch,
  person: AuditPerson | null,
): { key: keyof AuditFilters; label: string; clear: Partial<AuditFilters> }[] {
  const f = filtersOf(search);
  const chips: { key: keyof AuditFilters; label: string; clear: Partial<AuditFilters> }[] = [];
  if (f.person)
    chips.push({
      key: "person",
      label: personText(person, f.person),
      clear: { person: undefined },
    });
  if (f.action) chips.push({ key: "action", label: f.action, clear: { action: undefined } });
  if (f.type) {
    const label = f.id ? `${recordTypeLabel(f.type)} · ${shortId(f.id)}` : recordTypeLabel(f.type);
    chips.push({ key: "type", label, clear: { type: undefined, id: undefined } });
  }
  if (f.from)
    chips.push({ key: "from", label: `From ${auditDay(f.from)}`, clear: { from: undefined } });
  if (f.to) chips.push({ key: "to", label: `To ${auditDay(f.to)}`, clear: { to: undefined } });
  return chips;
}

function cursorOf(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** The route's validateSearch: anything the log can't use is dropped, never an error */
export function parseAuditSearch(raw: Record<string, unknown>): AuditSearch {
  // The router's parser turns "842" into 842, so a numeric id comes back as text
  const text = (key: string) => {
    const v = raw[key];
    return typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;
  };
  const out: AuditSearch = cleanFilters({
    person: text("person")?.slice(0, 200),
    action: text("action"),
    type: text("type"),
    id: text("id")?.slice(0, 200),
    from: text("from"),
    to: text("to"),
  });
  const before = cursorOf(raw.before);
  const after = cursorOf(raw.after);
  if (before !== undefined) out.before = before;
  else if (after !== undefined) out.after = after;
  return out;
}
