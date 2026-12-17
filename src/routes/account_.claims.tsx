import { useEffect, useRef } from "react";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { AccountShell } from "#/features/account/AccountShell";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { ClaimsCentre, type SavedNotice } from "#/features/claims/ClaimsCentre";
import { getMyClaimsCentreFn } from "#/features/claims/server";

// The Claims tab (6.4, decision 9). The same guard as the other account tabs; the data layer
// checks the Actor. A step that saved arrives with `saved`, shown once as a toast and then dropped
// from the address.
const NOTICES: readonly SavedNotice[] = ["draft", "deleted"];

export const Route = createFileRoute("/account_/claims")({
  validateSearch: (search: Record<string, unknown>): { saved?: SavedNotice } =>
    NOTICES.includes(search.saved as SavedNotice) ? { saved: search.saved as SavedNotice } : {},
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async ({ location }) => {
    await requireSignedIn(location);
    const summary = await getAccountSummary();
    if (!summary) throw redirect({ to: "/login", search: { redirect: "/account/claims" } });
    return { summary };
  },
  loader: async ({ context }) => ({
    summary: context.summary,
    centre: await getMyClaimsCentreFn(),
  }),
  head: () => ({ meta: [{ title: "Claims · Kerb" }] }),
  component: Claims,
});

function Claims() {
  const { summary, centre } = Route.useLoaderData();
  const { saved } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AccountShell name={summary.displayName} userId={summary.user.id} current="claims">
      <ClaimsCentre centre={centre} saved={saved ?? null} />
      <DropSaved
        active={Boolean(saved)}
        onDrop={() => void navigate({ search: {}, replace: true })}
      />
    </AccountShell>
  );
}

/** Takes `saved` out of the address once the toast has shown, so a reload doesn't repeat it */
function DropSaved({ active, onDrop }: { active: boolean; onDrop: () => void }) {
  const done = useRef(false);
  useEffect(() => {
    if (!active || done.current) return;
    done.current = true;
    onDrop();
  }, [active, onDrop]);
  return null;
}
