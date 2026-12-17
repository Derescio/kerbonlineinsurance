import { createFileRoute, redirect } from "@tanstack/react-router";

import { AccountShell } from "#/features/account/AccountShell";
import { PolicyDetailPage } from "#/features/account/PolicyDetailPage";
import { getMyPolicyFn } from "#/features/account/policies";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { todayIso } from "#/features/quote/schemas/dates";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Policy detail (6.2, decision 1). Someone else's reference, or a missing one, is the site's
// not-found page: getMyPolicyFn throws notFound().
export const Route = createFileRoute("/account_/policies_/$reference")({
  // A top-up's Stripe return names its change (6.3b); Pay to renew's its session (6.3e); Kerbie's
  // "Continue to payment" its action (7.5, decision 10), a uuid or nothing
  validateSearch: (
    search: Record<string, unknown>,
  ): { change?: string; renewal?: string; kerbie?: string } => ({
    ...(typeof search.change === "string" ? { change: search.change } : {}),
    ...(typeof search.renewal === "string" ? { renewal: search.renewal } : {}),
    ...(typeof search.kerbie === "string" && UUID.test(search.kerbie)
      ? { kerbie: search.kerbie }
      : {}),
  }),
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async ({ location }) => {
    await requireSignedIn(location);
    const summary = await getAccountSummary();
    if (!summary) throw redirect({ to: "/login", search: { redirect: location.pathname } });
    return { summary };
  },
  loader: async ({ context, params }) => ({
    summary: context.summary,
    policy: await getMyPolicyFn({ data: { reference: params.reference } }),
    // One day for the server render and the browser's hydration
    today: todayIso(new Date()),
  }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.policy.reference ?? "Policy"} · Kerb` }],
  }),
  component: PolicyDetail,
});

function PolicyDetail() {
  const { summary, policy, today } = Route.useLoaderData();
  const { change, renewal, kerbie } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AccountShell
      name={summary.displayName}
      userId={summary.user.id}
      current="policies"
      tint={policy.product === "car" || policy.product === "home" ? policy.product : null}
    >
      <PolicyDetailPage
        policy={policy}
        today={today}
        returnedChange={change ?? null}
        returnedRenewal={renewal ?? null}
        kerbieAction={kerbie ?? null}
        onKerbieClosed={() =>
          void navigate({ search: (prev) => ({ ...prev, kerbie: undefined }), replace: true })
        }
      />
    </AccountShell>
  );
}
