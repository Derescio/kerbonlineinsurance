import { createFileRoute, redirect } from "@tanstack/react-router";

import { AccountShell } from "#/features/account/AccountShell";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { draftHref } from "#/features/claims/ClaimsCentre";
import { IncidentStep } from "#/features/claims/IncidentStep";
import { goAfterIncident } from "#/features/claims/navigation";
import { getMyClaimsCentreFn } from "#/features/claims/server";

// Step 1 for a new claim (6.4, decisions 3, 4 and 6). `?policy=` comes from a policy page's
// "Start a claim": a policy that already has a draft opens that draft instead, and one that can't
// be claimed on is ignored. With nothing to claim on, the Claims centre says why.
export const Route = createFileRoute("/account_/claims_/new")({
  validateSearch: (search: Record<string, unknown>): { policy?: string } =>
    typeof search.policy === "string" ? { policy: search.policy } : {},
  loaderDeps: ({ search }) => ({ policy: search.policy ?? null }),
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async ({ location }) => {
    await requireSignedIn(location);
    const summary = await getAccountSummary();
    if (!summary) throw redirect({ to: "/login", search: { redirect: location.href } });
    return { summary };
  },
  loader: async ({ context, deps }) => {
    const centre = await getMyClaimsCentreFn();
    if (centre.eligiblePolicies.length === 0) throw redirect({ to: "/account/claims" });
    const chosen = centre.eligiblePolicies.find((p) => p.reference === deps.policy);
    const draft = chosen?.draftReference
      ? centre.drafts.find((d) => d.reference === chosen.draftReference)
      : undefined;
    if (draft) throw redirect({ href: draftHref(draft) });
    return {
      summary: context.summary,
      policies: centre.eligiblePolicies,
      preselected: chosen?.reference ?? null,
    };
  },
  head: () => ({ meta: [{ title: "Start a claim · Kerb" }] }),
  component: NewClaim,
});

function NewClaim() {
  const { summary, policies, preselected } = Route.useLoaderData();
  return (
    <AccountShell name={summary.displayName} userId={summary.user.id} current="claims">
      <IncidentStep
        policies={policies}
        preselected={preselected}
        draft={null}
        onDone={goAfterIncident}
      />
    </AccountShell>
  );
}
