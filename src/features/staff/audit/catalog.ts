import { AUDIT_ACTIONS } from "#/server/audit/actions";

import { ROLE_LABELS, type AuditFilters } from "../types";

// What the audit log's filters accept (6.8c, decisions 2 and 7). No server modules: actions.ts is
// plain data, so the route, the components and the data layer share these.

export const AUDIT_ACTION_NAMES = Object.keys(AUDIT_ACTIONS).sort();

/** `staff` for `staff.added`: the part before the dot */
export function areaOf(action: string): string {
  return action.split(".")[0] ?? action;
}

export const AUDIT_AREAS = [...new Set(AUDIT_ACTION_NAMES.map(areaOf))].sort();

/** Every action in an area, for an exact match */
export function actionsInArea(area: string): string[] {
  return AUDIT_ACTION_NAMES.filter((a) => areaOf(a) === area);
}

export const AUDIT_ENTITY_TYPES = [
  ...new Set(Object.values(AUDIT_ACTIONS).map((a) => a.entityType as string)),
].sort();

export function isAuditAction(value: string): value is keyof typeof AUDIT_ACTIONS {
  return Object.hasOwn(AUDIT_ACTIONS, value);
}

export function describeAction(action: string): string {
  return isAuditAction(action) ? AUDIT_ACTIONS[action].description : action;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day as `yyyy-mm-dd`, in years Postgres's date arithmetic always holds */
export function isDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const year = Number(value.slice(0, 4));
  if (year < 2000 || year > 2100) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Drops every value the log can't filter on, so a hand-edited URL never errors */
export function cleanFilters(raw: AuditFilters): AuditFilters {
  const out: AuditFilters = {};
  const person = raw.person?.trim();
  if (person) out.person = person;
  const action = raw.action?.trim();
  if (action && (isAuditAction(action) || AUDIT_AREAS.includes(action))) out.action = action;
  const type = raw.type?.trim();
  if (type && AUDIT_ENTITY_TYPES.includes(type)) {
    out.type = type;
    const id = raw.id?.trim();
    if (id) out.id = id;
  }
  if (raw.from && isDay(raw.from)) out.from = raw.from;
  if (raw.to && isDay(raw.to)) out.to = raw.to;
  return out;
}

/** `actor_role` as people read it: "Admin, Claims handler", "Customer", or null for the system */
export function roleLabelOf(actorRole: string | null): string | null {
  if (!actorRole) return null;
  const parts = actorRole.split(",").map((r) => r.trim());
  // Admin first, as the staff page puts it
  parts.sort((a, b) => (a === "admin" ? -1 : b === "admin" ? 1 : a.localeCompare(b)));
  return parts
    .map((r) => (r === "customer" ? "Customer" : (ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r)))
    .join(", ");
}
