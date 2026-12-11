import { createFileRoute } from "@tanstack/react-router";

import { useLiveRefresh } from "#/features/claims/use-live-refresh";
import { ClaimQueue } from "#/features/staff/claims/ClaimQueue";
import { claimActions } from "#/features/staff/claims/actions";
import { NoClaimAccess } from "#/features/staff/claims/NoClaimAccess";
import { claimQueueSearch } from "#/features/staff/claims/search";
import {
  staffAssignableHandlersFn,
  staffClaimCountsFn,
  staffListClaimsFn,
} from "#/features/staff/server";

// The staff claims queue (6.10, decisions 1–7). Staff without claims access get the console with
// the no-access card; the data layer refuses them anyway.
export const Route = createFileRoute("/_staff/staff/claims/")({
  validateSearch: claimQueueSearch,
  loaderDeps: ({ search: { owner, status } }) => ({ owner, status }),
  loader: async ({ context, deps: { owner, status } }) => {
    const claims = context.staffConsole.nav.claims;
    if (!claims) return { noAccess: true as const };
    // A handler can't filter by someone else
    const shown = claims.canAssign || !owner.startsWith("H-") ? owner : "all";
    const [first, counts, handlers] = await Promise.all([
      staffListClaimsFn({ data: { owner: shown, status } }),
      staffClaimCountsFn(),
      claims.canAssign ? staffAssignableHandlersFn() : null,
    ]);
    return {
      noAccess: false as const,
      owner: shown,
      status,
      first,
      counts,
      handlers,
      now: Date.now(),
    };
  },
  head: () => ({ meta: [{ title: "Claims · Kerb ops" }] }),
  component: ClaimsRoute,
});

function ClaimsRoute() {
  const loaded = Route.useLoaderData();
  useLiveRefresh();
  if (loaded.noAccess) return <NoClaimAccess />;
  return (
    <ClaimQueue
      owner={loaded.owner}
      status={loaded.status}
      counts={loaded.counts}
      first={loaded.first}
      handlers={loaded.handlers}
      actions={claimActions}
      now={loaded.now}
    />
  );
}
