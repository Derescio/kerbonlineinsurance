import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { actorMiddleware } from "#/server/auth/middleware";
import type {
  ConfirmChangeResult,
  PriceChangeResult,
  SendForReviewResult,
} from "#/server/policy-changes/writes";

// Policy changes' server functions (6.3b). Server modules are imported inside the handlers so the
// database stays server-side.

export interface PriceChangeEnvelope {
  input: { reference: string; change: unknown };
}

export interface ChangeIdEnvelope {
  input: { changeId: string };
  idempotencyKey?: string;
}

/** Prices a change as the dialog's form fills in; writes the priced row Confirm sends back */
export const priceMyPolicyChangeFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: PriceChangeEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<PriceChangeResult>> => {
    const { priceMyPolicyChange } = await import("#/server/policy-changes/writes");
    return priceMyPolicyChange(context.actor, data, { headers: getRequestHeaders() });
  });

/** Confirms a priced change; one idempotency key per press */
export const confirmMyPolicyChangeFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: ChangeIdEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<ConfirmChangeResult>> => {
    const { confirmMyPolicyChange } = await import("#/server/policy-changes/writes");
    return confirmMyPolicyChange(context.actor, data, { headers: getRequestHeaders() });
  });

/** Drops a priced change, or one waiting for its top-up (its session is expired) */
export const abandonMyPolicyChangeFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: ChangeIdEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ status: "abandoned" }>> => {
    const { abandonMyPolicyChange } = await import("#/server/policy-changes/writes");
    return abandonMyPolicyChange(context.actor, data, { headers: getRequestHeaders() });
  });

/** Keep my policy (6.3d): withdraws a scheduled cancellation; one idempotency key per press */
export const keepMyPolicyFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: ChangeIdEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ status: "withdrawn" }>> => {
    const { keepMyPolicy } = await import("#/server/policy-changes/writes");
    return keepMyPolicy(context.actor, data, { headers: getRequestHeaders() });
  });

/** Sends a referred change for an underwriter's review (6.11b); one idempotency key per press */
export const sendMyChangeForReviewFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: PriceChangeEnvelope & { idempotencyKey?: string }) => data)
  .handler(async ({ context, data }): Promise<WriteResult<SendForReviewResult>> => {
    const { sendMyChangeForReview } = await import("#/server/policy-changes/writes");
    return sendMyChangeForReview(context.actor, data, { headers: getRequestHeaders() });
  });

/** Prices an approved referral for today, with its loading (6.11b) */
export const priceMyApprovedChangeFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: ChangeIdEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<PriceChangeResult>> => {
    const { priceMyApprovedChange } = await import("#/server/policy-changes/writes");
    return priceMyApprovedChange(context.actor, data, { headers: getRequestHeaders() });
  });

/** Withdraws a change waiting for review or approved (6.11b) */
export const withdrawMyChangeFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: ChangeIdEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ status: "withdrawn" }>> => {
    const { withdrawMyChange } = await import("#/server/policy-changes/writes");
    return withdrawMyChange(context.actor, data, { headers: getRequestHeaders() });
  });

/** Back on the policy page with a top-up waiting: applies it if Stripe has it paid */
export const checkMyTopUpFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { changeId: string }) => data)
  .handler(async ({ context, data }): Promise<{ status: string }> => {
    const { checkMyTopUp } = await import("#/server/policy-changes/writes");
    return checkMyTopUp(context.actor, data);
  });
