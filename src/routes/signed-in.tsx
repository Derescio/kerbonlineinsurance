import { createFileRoute, redirect } from "@tanstack/react-router";

import { getLandingFn } from "#/features/staff/access";

// Where a sign-in with nowhere particular to go lands (6.10, decision 1): staff with claims access
// on their claims, everyone else on their account. It shows nothing.
export const Route = createFileRoute("/signed-in")({
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async () => {
    throw redirect({ href: await getLandingFn() });
  },
});
