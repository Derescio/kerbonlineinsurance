import { z } from "zod";

import { CLAIM_STATUS_FILTERS, type ClaimOwner, type ClaimStatusFilter } from "./types";

// The queue's filters, as the URL holds them (6.10, decision 4)

export const claimQueueSearch = z.object({
  owner: z
    .string()
    .regex(/^(unassigned|mine|all|H-[0-9]{3})$/)
    .catch("unassigned")
    .default("unassigned"),
  status: z.enum(CLAIM_STATUS_FILTERS).catch("open").default("open"),
});

export function queueHref(owner: ClaimOwner, status: ClaimStatusFilter): string {
  const params = new URLSearchParams();
  if (owner !== "unassigned") params.set("owner", owner);
  if (status !== "open") params.set("status", status);
  const query = params.toString();
  return query ? `/staff/claims?${query}` : "/staff/claims";
}

export const STATUS_FILTER_LABELS: Record<ClaimStatusFilter, string> = {
  open: "Open",
  received: "Received",
  assessing: "Being assessed",
  approved: "Approved",
  declined: "Declined",
  settled: "Paid",
};
