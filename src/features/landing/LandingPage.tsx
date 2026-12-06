import { ClosingCta } from "./ClosingCta";
import { Hero } from "./Hero";
import { HowItWorks } from "./HowItWorks";
import { InsuranceTypes } from "./InsuranceTypes";
import { QuickActions } from "./QuickActions";
import { TrustStrip } from "./TrustStrip";
import { WhatCustomersSay } from "./WhatCustomersSay";

import type { PublicReview, PublicReviewSummary } from "#/features/reviews/public/types";

/** The rating and latest reviews from the route's loader (6.9) */
export interface LandingReviews {
  summary: PublicReviewSummary;
  latest: PublicReview[];
}

/** The landing page body, in Figma order (Landing page – Split hero, 53:1936). */
export function LandingPage({ reviews }: { reviews?: LandingReviews }) {
  const average = reviews?.summary.average ?? null;
  return (
    <>
      <Hero />
      <TrustStrip rating={average === null ? null : { average, count: reviews!.summary.count }} />
      <WhatCustomersSay reviews={reviews?.latest ?? []} count={reviews?.summary.count} />
      <InsuranceTypes />
      <HowItWorks />
      <QuickActions />
      <ClosingCta />
    </>
  );
}
