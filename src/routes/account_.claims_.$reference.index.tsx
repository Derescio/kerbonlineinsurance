import { createFileRoute, redirect } from "@tanstack/react-router";
import { useCallback } from "react";

import { AccountShell } from "#/features/account/AccountShell";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { ClaimFiles } from "#/features/claims/ClaimFiles";
import { ClaimMessages } from "#/features/claims/ClaimMessages";
import { ClaimPage } from "#/features/claims/ClaimPage";
import {
  getMyClaimDraftFn,
  getMyClaimPageFn,
  markMyClaimSeenFn,
  sendMyClaimMessageFn,
} from "#/features/claims/server";
import { draftHref } from "#/features/claims/ClaimsCentre";
import { useLiveRefresh } from "#/features/claims/use-live-refresh";

// A sent claim's page (6.6, decision 1). Someone else's reference is the not-found page; a draft
// goes to the step it's waiting on. Refreshed every 30 seconds while visible (decision 13).
export const Route = createFileRoute("/account_/claims_/$reference/")({
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async ({ location }) => {
    await requireSignedIn(location);
    const summary = await getAccountSummary();
    if (!summary) throw redirect({ to: "/login", search: { redirect: location.pathname } });
    return { summary };
  },
  loader: async ({ context, params }) => {
    // Taken before the read: everything up to now is in what the page shows (decision 10)
    const now = Date.now();
    const read = await getMyClaimPageFn({ data: { reference: params.reference } });
    if (read.status === "draft") {
      const draft = await getMyClaimDraftFn({ data: { reference: params.reference } });
      if (draft.status === "draft") throw redirect({ href: draftHref(draftSummary(draft.claim)) });
      throw redirect({ to: "/account/claims" });
    }
    return { summary: context.summary, claim: read.claim, now };
  },
  head: ({ params }) => ({ meta: [{ title: `Claim ${params.reference} · Kerb` }] }),
  component: Claim,
});

/** The draft's state as the Claims centre's resume link reads it (6.5's rule) */
function draftSummary(draft: {
  reference: string;
  day: string | null;
  location: string | null;
  description: string | null;
}) {
  return {
    reference: draft.reference,
    hasDetails: draft.day !== null || draft.location !== null || draft.description !== null,
    detailsComplete: draft.day !== null && !!draft.location && !!draft.description,
  };
}

function Claim() {
  const { summary, claim, now } = Route.useLoaderData();
  useLiveRefresh();
  const markSeen = useCallback(
    (upTo: Date) =>
      markMyClaimSeenFn({ data: { reference: claim.reference, upTo: upTo.toISOString() } }),
    [claim.reference],
  );
  const send = useCallback(
    (body: string, key: string) =>
      sendMyClaimMessageFn({
        data: { input: { reference: claim.reference, body }, idempotencyKey: key },
      }),
    [claim.reference],
  );
  return (
    <AccountShell name={summary.user.name} current="claims">
      <ClaimPage
        claim={claim}
        now={new Date(now)}
        markSeen={markSeen}
        messages={
          <ClaimMessages
            status={claim.status}
            handlerName={claim.handlerName}
            messages={claim.messages}
            send={send}
          />
        }
        files={
          <ClaimFiles
            claimId={claim.id}
            reference={claim.reference}
            status={claim.status}
            submittedAt={claim.submittedAt}
            files={claim.files}
          />
        }
      />
    </AccountShell>
  );
}
