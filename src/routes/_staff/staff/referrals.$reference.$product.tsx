import { createFileRoute, useRouter } from "@tanstack/react-router";

import { useLiveRefresh } from "#/features/claims/use-live-refresh";
import { referralActions } from "#/features/staff/referrals/actions";
import { NoReferralAccess } from "#/features/staff/referrals/NoReferralAccess";
import { ReferralPage } from "#/features/staff/referrals/ReferralPage";
import { staffGetReferralFn } from "#/features/staff/server";

// A referral in the staff console (6.11, decisions 7–12). Opening it is audited as referral.viewed
// (once per person per 15 minutes); the page re-reads every 30 seconds.
export const Route = createFileRoute("/_staff/staff/referrals/$reference/$product")({
  loader: async ({ context, params: { reference, product } }) => {
    if (!context.staffConsole.nav.referrals) return { noAccess: true as const };
    const referral = await staffGetReferralFn({ data: { reference, product } });
    return { noAccess: false as const, referral, now: Date.now() };
  },
  head: ({ params }) => ({ meta: [{ title: `${params.reference} · Kerb ops` }] }),
  component: ReferralRoute,
});

function ReferralRoute() {
  const loaded = Route.useLoaderData();
  const router = useRouter();
  useLiveRefresh();
  if (loaded.noAccess) return <NoReferralAccess />;
  return (
    <ReferralPage
      key={loaded.referral.quoteItemId}
      referral={loaded.referral}
      actions={referralActions}
      now={loaded.now}
      onChanged={() => void router.invalidate()}
    />
  );
}
