import { Outlet, createFileRoute, redirect, useLocation } from "@tanstack/react-router";

import { accountTwoFactorHref, twoFactorChallengeHref } from "#/features/auth/guard";
import { logOutHome } from "#/features/auth/log-out";
import { getStaffAccess } from "#/features/staff/access";
import { getStaffConsoleFn } from "#/features/staff/server";
import { StaffConsole, type StaffTool } from "#/features/staff/StaffConsole";

// Pathless layout for the staff area. UX only: the data layer decides who can read what. Staff need
// 2FA on (frame 12, on /account/two-factor) and a session that has given its code (frame 09) (4.6,
// call 14). The staff console (6.8, decision 2) wraps every /staff and /admin page (6.10): the
// person and the counts are read here, so the pages below know which tools the person may use;
// router.invalidate() re-reads them.
export const Route = createFileRoute("/_staff")({
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async ({ location }) => {
    const access = await getStaffAccess();
    if (access === "guest") throw redirect({ to: "/login", search: { redirect: location.href } });
    if (access === "customer") throw redirect({ to: "/account" });
    if (access === "needs_two_factor")
      throw redirect({ href: accountTwoFactorHref(location.href) });
    if (access === "needs_code") throw redirect({ href: twoFactorChallengeHref(location.href) });
    return { staffConsole: await getStaffConsoleFn() };
  },
  // One instant for the server render and the browser's hydration (as /account)
  loader: ({ context }) => ({ data: context.staffConsole, now: Date.now() }),
  component: StaffLayout,
});

function toolFor(pathname: string): StaffTool | null {
  if (pathname.startsWith("/staff/claims")) return "claims";
  if (pathname.startsWith("/staff/referrals")) return "referrals";
  if (pathname.startsWith("/staff/imports")) return "imports";
  if (pathname.startsWith("/admin/reviews")) return "reviews";
  if (pathname.startsWith("/admin/users")) return "staff";
  if (pathname.startsWith("/admin/audit")) return "audit";
  return null;
}

function StaffLayout() {
  const { data, now } = Route.useLoaderData();
  const { pathname } = useLocation();
  return (
    <StaffConsole data={data} current={toolFor(pathname)} now={now} onLogOut={logOutHome}>
      <Outlet />
    </StaffConsole>
  );
}
