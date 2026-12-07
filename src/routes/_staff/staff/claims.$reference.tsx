import { createFileRoute, useRouter } from "@tanstack/react-router";

import { useLiveRefresh } from "#/features/claims/use-live-refresh";
import { claimActions } from "#/features/staff/claims/actions";
import { NoClaimAccess } from "#/features/staff/claims/NoClaimAccess";
import { StaffClaimPage } from "#/features/staff/claims/StaffClaimPage";
import { staffGetClaimFn } from "#/features/staff/server";

// A claim in the staff console (6.10, decisions 8–20). Opening it is audited as claim.viewed and
// marks the customer's messages read; the page re-reads every 30 seconds, keeping the composer's
// text (it's local state).
export const Route = createFileRoute("/_staff/staff/claims/$reference")({
  loader: async ({ context, params: { reference } }) => {
    const claims = context.staffConsole.nav.claims;
    if (!claims) return { noAccess: true as const };
    const claim = await staffGetClaimFn({ data: { reference } });
    return { noAccess: false as const, claim, canAssign: claims.canAssign, now: Date.now() };
  },
  head: ({ params }) => ({ meta: [{ title: `${params.reference} · Kerb ops` }] }),
  component: ClaimRoute,
});

function ClaimRoute() {
  const loaded = Route.useLoaderData();
  const router = useRouter();
  useLiveRefresh();
  if (loaded.noAccess) return <NoClaimAccess />;
  return (
    <StaffClaimPage
      key={loaded.claim.reference}
      claim={loaded.claim}
      canAssign={loaded.canAssign}
      actions={claimActions}
      now={loaded.now}
      onChanged={() => void router.invalidate()}
    />
  );
}
