import { tool, type ToolSet } from "ai";
import { z } from "zod";

import type { KerbieDisplay, KerbieToolName } from "#/features/kerbie/display";
import type { Actor } from "#/server/auth/actor";

import { KERBIE_TOOL_TIMEOUT_MS } from "../config";
import { claimsDto, documentsDto, policiesDto, reviewsDto } from "./dto";
import { dbSources, type KerbieSources } from "./sources";

// Kerbie's tools per role (7.4, decisions 1, 2 and 6). Tools render before the system prompt, so
// each role's list is the same names, descriptions and schemas in the same order on every call
// (cost rule 1). The actor comes from the session through this closure: no input can name a
// user, a customer, a policy, a claim or a role.

export type KerbieRole = "guest" | "customer";

/** Staff without a customer record get the guest set; any other signed-in person, the customer set */
export function kerbieRole(actor: Actor | null): KerbieRole {
  if (!actor) return "guest";
  return actor.staff && !actor.customerId ? "guest" : "customer";
}

/** What the model gets when a tool times out or fails (decision 6) */
export const TOOL_UNAVAILABLE = {
  error: "unavailable",
  next: "Say you couldn't load it just now and offer the account page or contact us.",
} as const;

export interface ToolOutput {
  model: unknown;
  display: KerbieDisplay | null;
}

class ToolTimeout extends Error {
  override name = "ToolTimeout";
}

async function guarded(name: KerbieToolName, work: () => Promise<ToolOutput>): Promise<ToolOutput> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ToolTimeout()), KERBIE_TOOL_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    console.error("[kerbie] tool failed", {
      tool: name,
      name: error instanceof Error ? error.name : typeof error,
    });
    return { model: TOOL_UNAVAILABLE, display: null };
  } finally {
    clearTimeout(timer);
  }
}

const noInput = z.object({}).strict();
const reviewInput = z.object({ product: z.enum(["car", "home"]).optional() }).strict();

/** Only the model DTO goes to the model; the route sends the display DTO to the panel */
const toModelOutput = ({ output }: { output: ToolOutput }) => ({
  type: "json" as const,
  value: output.model as never,
});

function reviewTool(sources: KerbieSources) {
  return tool({
    description:
      "Kerb's published customer reviews: the average rating, how many there are and the topics mentioned most. Optionally for car or home insurance only.",
    inputSchema: reviewInput,
    execute: ({ product }: z.infer<typeof reviewInput>) =>
      guarded("getReviewSummary", async () =>
        reviewsDto({ ...(await sources.reviews(product)), product }),
      ),
    toModelOutput,
  });
}

/**
 * The tool set for this actor, keys in KERBIE_TOOL_NAMES order. `sources` is the database except
 * in the eval and tests.
 */
export function toolsFor(actor: Actor | null, sources: KerbieSources = dbSources): ToolSet {
  if (kerbieRole(actor) === "guest") return { getReviewSummary: reviewTool(sources) };
  const me = actor!;
  return {
    getMyClaims: tool({
      description:
        "This customer's claims: status, dates, whether a settlement is scheduled or paid, and new messages from the claims team.",
      inputSchema: noInput,
      execute: () => guarded("getMyClaims", async () => claimsDto(await sources.claims(me))),
      toModelOutput,
    }),
    getMyDocuments: tool({
      description:
        "This customer's policy documents: which certificates and schedules each policy has, and their dates.",
      inputSchema: noInput,
      execute: () =>
        guarded("getMyDocuments", async () => documentsDto(await sources.documents(me))),
      toModelOutput,
    }),
    getMyPolicies: tool({
      description:
        "This customer's policies: what each insures, cover level, dates, renewal, excess, add-ons, drivers, how it's paid and the next payment.",
      inputSchema: noInput,
      execute: () => guarded("getMyPolicies", async () => policiesDto(await sources.policies(me))),
      toModelOutput,
    }),
    getReviewSummary: reviewTool(sources),
  };
}
