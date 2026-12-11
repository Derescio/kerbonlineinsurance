import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";

import { AuditLog } from "#/features/staff/audit/AuditLog";
import { NoAuditAccess } from "#/features/staff/audit/NoAuditAccess";
import { parseAuditSearch } from "#/features/staff/audit/search";
import {
  auditFindPersonFn,
  auditLastCheckFn,
  auditListFn,
  auditPersonLabelFn,
  auditStaffPeopleFn,
  auditVerifyFn,
} from "#/features/staff/server";
import type { AuditActions } from "#/features/staff/types";

// The audit log (6.8c, decisions 1 and 2). Filters live in the URL; a value the log can't use is
// dropped. A person without audit.read (a claims handler) gets the no-access card, not an error.
export const Route = createFileRoute("/_staff/admin/audit")({
  validateSearch: (raw: Record<string, unknown>) => parseAuditSearch(raw),
  loaderDeps: ({ search }) => ({ search }),
  loader: async ({ context, deps: { search } }) => {
    if (!context.staffConsole.nav.audit) return { noAccess: true as const };
    const [page, people, lastCheck, personLabel] = await Promise.all([
      auditListFn({ data: search }),
      auditStaffPeopleFn(),
      auditLastCheckFn(),
      search.person ? auditPersonLabelFn({ data: { userId: search.person } }) : null,
    ]);
    return { noAccess: false as const, page, people, lastCheck, personLabel };
  },
  head: () => ({ meta: [{ title: "Audit log · Kerb ops" }] }),
  component: AuditRoute,
});

/** The page's server calls, handed to the shared components */
const actions: AuditActions = {
  findPerson: (email) => auditFindPersonFn({ data: { email } }),
  verify: () => auditVerifyFn(),
};

function AuditRoute() {
  const loaded = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  if (loaded.noAccess) return <NoAuditAccess />;
  return (
    <AuditLog
      search={search}
      page={loaded.page}
      people={loaded.people}
      personLabel={loaded.personLabel}
      lastCheck={loaded.lastCheck}
      actions={actions}
      onNavigate={(next) => void navigate({ to: "/admin/audit", search: next })}
      onChanged={() => void router.invalidate()}
    />
  );
}
