import { createFileRoute, redirect } from "@tanstack/react-router";

import { AccountShell } from "#/features/account/AccountShell";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { IncidentStep } from "#/features/claims/IncidentStep";
import { goAfterIncident } from "#/features/claims/navigation";
import { getMyClaimDraftFn } from "#/features/claims/server";

// Step 1 again for a draft, to change its type (6.4, decision 3). Someone else's reference, or a
// missing one, is the not-found page; a claim already sent goes to the Claims centre.
export const Route = createFileRoute("/account_/claims_/$reference/incident")({
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async ({ location }) => {
    await requireSignedIn(location);
    const summary = await getAccountSummary();
    if (!summary) throw redirect({ to: "/login", search: { redirect: location.pathname } });
    return { summary };
  },
  loader: async ({ context, params }) => {
    const read = await getMyClaimDraftFn({ data: { reference: params.reference } });
    if (read.status !== "draft") {
      // A claim already sent has its own page (6.6)
      throw redirect({
        to: "/account/claims/$reference",
        params: { reference: params.reference },
      });
    }
    return { summary: context.summary, draft: read.claim };
  },
  head: () => ({ meta: [{ title: "Your claim · Kerb" }] }),
  component: DraftIncident,
});

function DraftIncident() {
  const { summary, draft } = Route.useLoaderData();
  return (
    <AccountShell name={summary.displayName} userId={summary.user.id} current="claims">
      <IncidentStep
        policies={[draft.policy]}
        preselected={null}
        draft={draft}
        onDone={goAfterIncident}
      />
    </AccountShell>
  );
}
