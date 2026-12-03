import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { StaffListing, StaffMember } from "#/features/staff/types";
import { OPEN_CLAIM_STATUSES } from "#/server/account/constants";
import { claims, staffMembers, staffRoles, users } from "#/server/db/schema";
import type { StaffRole } from "#/server/db/schema/values";

import { defineRead } from "./define";

// Admins managing who is staff (6.8b). Every read and write needs staff.manage (admin only).

const statusInput = z.object({ status: z.enum(["active", "deactivated"]) });

/** The staff page: one tab's members, sorted by name, and both tabs' counts (decision 2) */
export const staffListMembers = defineRead(
  "staff.manage",
  statusInput,
  async (actor, { status }, db): Promise<StaffListing> => {
    const rows = await db
      .select({
        userId: staffMembers.userId,
        displayName: staffMembers.displayName,
        staffCode: staffMembers.staffCode,
        email: users.email,
        roles: sql<
          StaffRole[]
        >`coalesce(array_agg(${staffRoles.role} order by ${staffRoles.role}) filter (where ${staffRoles.role} is not null), '{}')`,
        startedAt: staffMembers.startedAt,
        deactivatedAt: staffMembers.deactivatedAt,
      })
      .from(staffMembers)
      .innerJoin(users, eq(users.id, staffMembers.userId))
      .leftJoin(staffRoles, eq(staffRoles.userId, staffMembers.userId))
      .where(
        status === "active"
          ? isNull(staffMembers.deactivatedAt)
          : isNotNull(staffMembers.deactivatedAt),
      )
      .groupBy(staffMembers.userId, users.email)
      .orderBy(asc(staffMembers.displayName), asc(staffMembers.staffCode));

    const totals = await db
      .select({ deactivated: sql<boolean>`${staffMembers.deactivatedAt} is not null`, n: count() })
      .from(staffMembers)
      .groupBy(sql`${staffMembers.deactivatedAt} is not null`);
    const counts = { active: 0, deactivated: 0 };
    for (const t of totals) counts[t.deactivated ? "deactivated" : "active"] = t.n;

    const members: StaffMember[] = rows.map((r) => ({ ...r, isYou: r.userId === actor.userId }));
    return { members, counts };
  },
);

/** How many open claims the deactivate dialog says go back to the queue (decision 5) */
export const staffOpenClaimCount = defineRead(
  "staff.manage",
  z.object({ userId: z.string().min(1) }),
  async (_actor, { userId }, db): Promise<{ count: number }> => {
    const [row] = await db
      .select({ n: count() })
      .from(claims)
      .where(
        and(eq(claims.assignedHandlerId, userId), inArray(claims.status, [...OPEN_CLAIM_STATUSES])),
      );
    return { count: row?.n ?? 0 };
  },
);
