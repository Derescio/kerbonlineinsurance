import { createFileRoute, redirect } from "@tanstack/react-router";

import { AccountShell } from "#/features/account/AccountShell";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { ReviewStep } from "#/features/claims/ReviewStep";
import { getMyClaimDraftFn, listMyClaimFilesFn } from "#/features/claims/server";

// Step 4, "Review your claim" (6.5, decisions 1 and 6). Someone else's reference is the
// not-found page; a claim already sent goes to its Submitted page.
export const Route = createFileRoute("/account_/claims_/$reference/review")({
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
      throw redirect({
        to: "/account/claims/$reference",
        params: { reference: params.reference },
      });
    }
    const files = await listMyClaimFilesFn({ data: { claimId: read.claim.id } });
    return { summary: context.summary, draft: read.claim, files };
  },
  head: () => ({ meta: [{ title: "Review your claim · Kerb" }] }),
  component: Review,
});

function Review() {
  const { summary, draft, files } = Route.useLoaderData();
  return (
    <AccountShell name={summary.displayName} userId={summary.user.id} current="claims">
      <ReviewStep draft={draft} files={files} />
    </AccountShell>
  );
}
