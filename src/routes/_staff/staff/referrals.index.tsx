import { createFileRoute } from "@tanstack/react-router";

import { useLiveRefresh } from "#/features/claims/use-live-refresh";
import { referralActions } from "#/features/staff/referrals/actions";
import { NoReferralAccess } from "#/features/staff/referrals/NoReferralAccess";
import { ReferralQueue } from "#/features/staff/referrals/ReferralQueue";
import { referralQueueSearch } from "#/features/staff/referrals/search";
import { staffListQueueFn } from "#/features/staff/server";

// The staff referral queue (6.11, decisions 1–6). Staff without referral access get the console
// with the no-access card; the data layer refuses them anyway.
export const Route = createFileRoute("/_staff/staff/referrals/")({
  validateSearch: referralQueueSearch,
  loaderDeps: ({ search: { status, product, q, type } }) => ({ status, product, q, type }),
  loader: async ({ context, deps: { status, product, q, type } }) => {
    const referrals = context.staffConsole.nav.referrals;
    if (!referrals) return { noAccess: true as const };
    const first = await staffListQueueFn({ data: { status, product, q, type } });
    return {
      noAccess: false as const,
      status,
      product,
      q,
      type,
      waiting: referrals.waiting,
      first,
      now: Date.now(),
    };
  },
  head: () => ({ meta: [{ title: "Referrals · Kerb ops" }] }),
  component: ReferralsRoute,
});

function ReferralsRoute() {
  const loaded = Route.useLoaderData();
  useLiveRefresh();
  if (loaded.noAccess) return <NoReferralAccess />;
  return (
    <ReferralQueue
      status={loaded.status}
      product={loaded.product}
      q={loaded.q}
      type={loaded.type}
      waiting={loaded.waiting}
      first={loaded.first}
      actions={referralActions}
      now={loaded.now}
    />
  );
}
