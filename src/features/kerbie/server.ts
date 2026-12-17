import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { actorMiddleware } from "#/server/auth/middleware";

import type { ActionResult } from "./display";

// Kerbie's confirm card's server function (7.5, decision 14). The server module is imported inside
// the handler so the database stays server-side.

export interface DecideEnvelope {
  input: { actionId: string; decision: "confirm" | "cancel" };
  idempotencyKey: string;
}

/** Confirm or Cancel on a confirm card, or the policy page finishing a top-up; one key per card */
export const confirmKerbieActionFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: DecideEnvelope) => data)
  .handler(async ({ context, data }): Promise<WriteResult<ActionResult>> => {
    const { confirmKerbieAction } = await import("#/server/kerbie/actions/decide");
    return confirmKerbieAction(context.actor, data, { headers: getRequestHeaders() });
  });
