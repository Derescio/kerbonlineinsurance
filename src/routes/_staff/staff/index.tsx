import { createFileRoute, redirect } from "@tanstack/react-router";

import { firstStaffPath } from "#/features/staff/landing";

// /staff opens the first tool the person can use (6.10, decision 1; 6.12, decision 3): the claims
// queue for handlers and admins, Imports for a data uploader
export const Route = createFileRoute("/_staff/staff/")({
  beforeLoad: ({ context }) => {
    throw redirect({ href: firstStaffPath(context.staffConsole.nav) });
  },
});
