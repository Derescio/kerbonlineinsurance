import { businessV1 } from "./business-v1";
import { carV1 } from "./car-v1";
import { carV2 } from "./car-v2";
import { homeV1 } from "./home-v1";
import { homeV2 } from "./home-v2";
import { homeV3 } from "./home-v3";
import type { RatingSource } from "./types";

// Every rating version the deploy writes (4.8). A new version is a new file added here; a deployed
// version is never edited (call 9). Later versions come after the v1s so each v1 keeps its place:
// home v2 (5.7c), then the 2027 rates (6.3e), which wait as `scheduled` until 1 Jan 2027.
export const RATING_SOURCES: readonly RatingSource[] = [
  carV1,
  homeV1,
  businessV1,
  homeV2,
  carV2,
  homeV3,
];
