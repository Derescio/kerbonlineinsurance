import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { actorMiddleware } from "#/server/auth/middleware";

// Review renewal's server functions (6.3e). Server modules are imported inside the handlers so the
// database stays server-side.

export interface SaveRenewalEnvelope {
  input: { reference: string; autoRenew: boolean; annualMileage?: number };
}

/** Saves the customer's renewal choice, and next year's mileage for a car */
export const saveMyRenewalFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: SaveRenewalEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ status: "saved" }>> => {
    const { saveMyRenewal } = await import("#/server/renewals/writes");
    return saveMyRenewal(context.actor, data, { headers: getRequestHeaders() });
  });

/** Pay to renew: an embedded Checkout for the renewal that couldn't be charged */
export const payMyRenewalFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: { reference: string } }) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ clientSecret: string }>> => {
    const { payMyRenewal } = await import("#/server/renewals/writes");
    return payMyRenewal(context.actor, data, { headers: getRequestHeaders() });
  });

/** Back from Pay to renew: writes next year's policy if Stripe has it paid */
export const checkMyRenewalFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { sessionId: string }) => data)
  .handler(async ({ context, data }): Promise<{ status: string }> => {
    const { checkMyRenewal } = await import("#/server/renewals/writes");
    return checkMyRenewal(context.actor, data);
  });
