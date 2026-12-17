import type { KerbieActionTool, KerbieDisplay } from "#/features/kerbie/display";
import type {
  PublicProduct,
  PublicReview,
  PublicReviewSummary,
} from "#/features/reviews/public/types";
import { todayIso } from "#/features/quote/schemas/dates";
import type { Actor } from "#/server/auth/actor";
import type { KerbieClaimSource } from "#/server/data/claims";
import type { NextPayment, PolicyDetail, PolicyListItem } from "#/server/data/policies";

import { keptPolicies } from "./dto";

// Where Kerbie's tools read from (7.4, decision 19): the database by default; the eval swaps in
// fixtures so it measures the model, not dev's data. Every account read goes through the existing
// defineRead functions with the session's actor, which filter by its customer id.

export interface KerbieSources {
  policies(
    actor: Actor,
  ): Promise<{ policies: PolicyDetail[]; nextPayment: NextPayment; today: string }>;
  documents(actor: Actor): Promise<{ policies: PolicyListItem[]; today: string }>;
  claims(actor: Actor): Promise<KerbieClaimSource[]>;
  reviews(
    product?: PublicProduct,
  ): Promise<{ summary: PublicReviewSummary; quotes: PublicReview[] }>;
  /** An action tool (7.5): checks, prices and records a proposal, or says what to ask instead */
  propose(
    actor: Actor,
    tool: KerbieActionTool,
    input: unknown,
    ctx: { headers: Headers },
  ): Promise<{ model: unknown; display: KerbieDisplay | null }>;
}

export const dbSources: KerbieSources = {
  async policies(actor) {
    const { listMyPolicies, getMyPolicy, getMyNextPayment } =
      await import("#/server/data/policies");
    const today = todayIso();
    // The detail read per kept policy, in parallel, inside the tool's one time limit (decision 24)
    const [list, nextPayment] = await Promise.all([
      listMyPolicies(actor, {}),
      getMyNextPayment(actor, {}),
    ]);
    const policies = await Promise.all(
      keptPolicies(list, today).map((p) => getMyPolicy(actor, { reference: p.reference })),
    );
    return { policies, nextPayment, today };
  },
  async documents(actor) {
    const { listMyPolicies } = await import("#/server/data/policies");
    return { policies: await listMyPolicies(actor, {}), today: todayIso() };
  },
  async claims(actor) {
    const { listMyClaimsForKerbie } = await import("#/server/data/claims");
    return listMyClaimsForKerbie(actor, {});
  },
  async reviews(product) {
    const { publicReviewSummary, topPublicQuotes } = await import("#/server/public/reviews");
    const [summary, quotes] = await Promise.all([
      publicReviewSummary({ product }),
      topPublicQuotes({ product }),
    ]);
    return { summary, quotes };
  },
  async propose(actor, tool, input, ctx) {
    const { proposeKerbieAction } = await import("../actions/propose");
    return proposeKerbieAction(actor, tool, input, ctx);
  },
};
