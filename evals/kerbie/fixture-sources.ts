import type { Actor } from "#/server/auth/actor";
import {
  CAR_POLICY,
  CLAIMS,
  FIXTURE_TODAY,
  HOME_POLICY,
  NEXT_PAYMENT,
  OLD_POLICY,
  QUOTES,
  REVIEW_SUMMARY,
  listItem,
} from "#/server/kerbie/tools/fixtures";
import { fixturePropose } from "#/server/kerbie/actions/fixture-propose";
import type { KerbieSources } from "#/server/kerbie/tools/sources";

// The eval's customer (7.4, decision 19): Kerbie's real tools and DTO mappers, reading the fixture
// account instead of the database, so a run measures the model on known data and costs no DB.

/** Only the fixture sources ever see this actor; it never reaches the database */
export const EVAL_CUSTOMER: Actor = {
  userId: "eval-customer",
  customerId: "eval-customer",
  staff: null,
  twoFactor: { enabled: false, verifiedAt: null },
};

const POLICIES = [CAR_POLICY, HOME_POLICY, OLD_POLICY];

export const fixtureSources: KerbieSources = {
  policies: async () => ({ policies: POLICIES, nextPayment: NEXT_PAYMENT, today: FIXTURE_TODAY }),
  documents: async () => ({ policies: POLICIES.map(listItem), today: FIXTURE_TODAY }),
  claims: async () => CLAIMS,
  reviews: async (product) => ({
    summary: REVIEW_SUMMARY,
    quotes: product ? QUOTES.filter((q) => q.product === product) : QUOTES,
  }),
  // A case's attempts are counted per run of the case (7.5, decision 20)
  propose: (_actor, tool, input) => fixturePropose(POLICIES, FIXTURE_TODAY)(tool, input),
};
