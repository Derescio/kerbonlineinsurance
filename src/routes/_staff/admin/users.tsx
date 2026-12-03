import { createFileRoute, useRouter } from "@tanstack/react-router";
import { z } from "zod";

import {
  staffAddMemberFn,
  staffChangeRolesFn,
  staffDeactivateFn,
  staffListMembersFn,
  staffOpenClaimCountFn,
  staffReactivateFn,
} from "#/features/staff/server";
import type { StaffActions } from "#/features/staff/types";
import { NoStaffAccess } from "#/features/staff/users/NoStaffAccess";
import { StaffList } from "#/features/staff/users/StaffList";

// The staff page (6.8b, decisions 1 and 2). A person without staff.manage (a claims handler) gets
// the console with the no-access card, not an error: the data layer refuses them anyway.
const search = z.object({
  status: z.enum(["active", "deactivated"]).catch("active").default("active"),
});

export const Route = createFileRoute("/_staff/admin/users")({
  validateSearch: search,
  loaderDeps: ({ search: { status } }) => ({ status }),
  loader: async ({ context, deps: { status } }) => {
    if (!context.staffConsole.nav.staff) return { noAccess: true as const, status };
    const listing = await staffListMembersFn({ data: { status } });
    return { noAccess: false as const, status, listing };
  },
  head: () => ({ meta: [{ title: "Staff · Kerb ops" }] }),
  component: StaffRoute,
});

/** The page's server calls, handed to the shared components */
const actions: StaffActions = {
  add: (input, idempotencyKey) => staffAddMemberFn({ data: { input, idempotencyKey } }),
  changeRoles: (input, idempotencyKey) => staffChangeRolesFn({ data: { input, idempotencyKey } }),
  deactivate: (userId, idempotencyKey) =>
    staffDeactivateFn({ data: { input: { userId }, idempotencyKey } }),
  reactivate: (userId, idempotencyKey) =>
    staffReactivateFn({ data: { input: { userId }, idempotencyKey } }),
  openClaimCount: (userId) => staffOpenClaimCountFn({ data: { userId } }),
};

function StaffRoute() {
  const loaded = Route.useLoaderData();
  const router = useRouter();
  if (loaded.noAccess) return <NoStaffAccess />;
  return (
    <StaffList
      key={loaded.status}
      status={loaded.status}
      listing={loaded.listing}
      actions={actions}
      onChanged={() => void router.invalidate()}
    />
  );
}
