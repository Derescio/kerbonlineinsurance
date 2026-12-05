import { Outlet, createFileRoute, useLocation } from "@tanstack/react-router";

import { logOutHome } from "#/features/auth/log-out";
import { getStaffConsoleFn } from "#/features/staff/server";
import { StaffConsole } from "#/features/staff/StaffConsole";

// The staff console (6.8, decision 2) around every /admin page. The _staff guard has already sent
// guests, customers and staff without a code away. beforeLoad puts the person and the counts in
// context, so the pages below know which tools the person may use; router.invalidate() re-reads them.
export const Route = createFileRoute("/_staff/admin")({
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async () => ({ staffConsole: await getStaffConsoleFn() }),
  // One instant for the server render and the browser's hydration (as /account)
  loader: ({ context }) => ({ data: context.staffConsole, now: Date.now() }),
  component: AdminLayout,
});

function AdminLayout() {
  const { data, now } = Route.useLoaderData();
  const { pathname } = useLocation();
  return (
    <StaffConsole
      data={data}
      current={
        pathname.startsWith("/admin/reviews")
          ? "reviews"
          : pathname.startsWith("/admin/users")
            ? "staff"
            : pathname.startsWith("/admin/audit")
              ? "audit"
              : null
      }
      now={now}
      onLogOut={logOutHome}
    >
      <Outlet />
    </StaffConsole>
  );
}
