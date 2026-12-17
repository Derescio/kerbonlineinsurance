import { createFileRoute, redirect } from "@tanstack/react-router";

import { AccountShell } from "#/features/account/AccountShell";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { getMySubmittedClaimFn } from "#/features/claims/server";
import { SubmittedPage } from "#/features/claims/SubmittedPage";

// The Submitted page (6.5, decisions 1 and 9). Someone else's reference is the not-found page;
// a draft goes back to its review step.
export const Route = createFileRoute("/account_/claims_/$reference/submitted")({
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async ({ location }) => {
    await requireSignedIn(location);
    const summary = await getAccountSummary();
    if (!summary) throw redirect({ to: "/login", search: { redirect: location.pathname } });
    return { summary };
  },
  loader: async ({ context, params }) => {
    const read = await getMySubmittedClaimFn({ data: { reference: params.reference } });
    if (read.status !== "submitted") {
      throw redirect({
        to: "/account/claims/$reference/review",
        params: { reference: params.reference },
      });
    }
    return { summary: context.summary, claim: read.claim };
  },
  head: () => ({ meta: [{ title: "Claim received · Kerb" }] }),
  component: Submitted,
});

function Submitted() {
  const { summary, claim } = Route.useLoaderData();
  return (
    <AccountShell name={summary.displayName} userId={summary.user.id} current="claims">
      <SubmittedPage claim={claim} />
    </AccountShell>
  );
}
