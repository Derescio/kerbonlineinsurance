import { Outlet, createFileRoute } from "@tanstack/react-router";

// The admin tools (6.8 onwards). The console around them is the _staff layout's (6.10).
export const Route = createFileRoute("/_staff/admin")({
  component: Outlet,
});
