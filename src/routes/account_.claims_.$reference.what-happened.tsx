import { createFileRoute, redirect } from "@tanstack/react-router";

import { AccountShell } from "#/features/account/AccountShell";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { goAfterDetails } from "#/features/claims/navigation";
import { getMyClaimDraftFn } from "#/features/claims/server";
import { WhatHappenedStep } from "#/features/claims/WhatHappenedStep";
import { todayIso } from "#/features/quote/schemas/dates";

// Step 2 (6.4, decisions 3 and 7). Someone else's reference, or a missing one, is the not-found
// page; a claim already sent goes to the Claims centre.
export const Route = createFileRoute("/account_/claims_/$reference/what-happened")({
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
    // One day for the server render and the browser's hydration
    return { summary: context.summary, draft: read.claim, today: todayIso(new Date()) };
  },
  head: () => ({ meta: [{ title: "Tell us what happened · Kerb" }] }),
  component: WhatHappened,
});

function WhatHappened() {
  const { summary, draft, today } = Route.useLoaderData();
  return (
    <AccountShell name={summary.displayName} userId={summary.user.id} current="claims">
      <WhatHappenedStep draft={draft} today={today} onDone={goAfterDetails} />
    </AccountShell>
  );
}
