import { createFileRoute, redirect } from "@tanstack/react-router";

// /staff opens the claims queue (6.10, decision 1)
export const Route = createFileRoute("/_staff/staff/")({
  beforeLoad: () => {
    throw redirect({ href: "/staff/claims" });
  },
});
