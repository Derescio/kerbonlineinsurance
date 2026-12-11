import { carV1 } from "./car-v1";
import type { RatingSource } from "./types";

// Car rating v2 (6.3e, decision 15): v1 with the base rate 6% up from 1 Jan 2027, as repair costs
// rise. Every factor is v1's, so each one's relative effect stays the same. Never edit once deployed.

export const carV2: RatingSource = {
  ...carV1,
  version: 2,
  effectiveFrom: "2027-01-01",
  notes: "v2 (6.3e): v1 with the base rate 6% up; see plan/phases/06-account-claims/03e-renewal.md",
  priceChangeReason: "repair costs have risen",
  parameters: { ...carV1.parameters, base_rate_pence: 48_760 },
};
