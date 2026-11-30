import { homeV2 } from "./home-v2";
import type { RatingSource } from "./types";

// Home rating v3 (6.3e, decision 15): v2 with the buildings and contents rates 4% up from 1 Jan
// 2027, as rebuilding costs rise. Every factor is v2's. Never edit once deployed.

export const homeV3: RatingSource = {
  ...homeV2,
  version: 3,
  effectiveFrom: "2027-01-01",
  notes:
    "v3 (6.3e): v2 with the buildings and contents rates 4% up; see plan/phases/06-account-claims/03e-renewal.md",
  priceChangeReason: "rebuilding costs have risen",
  parameters: { ...homeV2.parameters, buildings_rate_pence: 78, contents_rate_pence: 197.6 },
};
