import { createFileRoute, redirect } from "@tanstack/react-router";

// /admin opens the first built tool (6.8, decision 1)
export const Route = createFileRoute("/_staff/admin/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/reviews", search: { status: "pending" } });
  },
});
