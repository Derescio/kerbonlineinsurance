import { createFileRoute, useRouter } from "@tanstack/react-router";

import { useLiveRefresh } from "#/features/claims/use-live-refresh";
import { changeReferralActions } from "#/features/staff/referrals/actions";
import { ChangeReferralPage } from "#/features/staff/referrals/ChangeReferralPage";
import { NoReferralAccess } from "#/features/staff/referrals/NoReferralAccess";
import { staffGetChangeReferralFn } from "#/features/staff/server";

// A referred policy change in the staff console (6.11b, decisions 7 to 9). Opening it is audited as
// referral.change_viewed (once per person per 15 minutes); the page re-reads every 30 seconds.
export const Route = createFileRoute("/_staff/staff/referrals/change/$id")({
  loader: async ({ context, params: { id } }) => {
    if (!context.staffConsole.nav.referrals) return { noAccess: true as const };
    const view = await staffGetChangeReferralFn({ data: { id } });
    return { noAccess: false as const, view, now: Date.now() };
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title:
          loaderData && !loaderData.noAccess
            ? `${loaderData.view.policyReference} change · Kerb ops`
            : "Policy change · Kerb ops",
      },
    ],
  }),
  component: ChangeReferralRoute,
});

function ChangeReferralRoute() {
  const loaded = Route.useLoaderData();
  const router = useRouter();
  useLiveRefresh();
  if (loaded.noAccess) return <NoReferralAccess />;
  return (
    <ChangeReferralPage
      key={loaded.view.changeId}
      view={loaded.view}
      actions={changeReferralActions}
      now={loaded.now}
      onChanged={() => void router.invalidate()}
    />
  );
}
