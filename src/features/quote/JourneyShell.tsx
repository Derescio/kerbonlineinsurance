import { Link } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import { Card } from "#/components/display/Card";
import { anonymousId } from "#/lib/analytics";

import { beginJourney, markStartRecorded, type FromCustomer } from "./journey-store";
import { postcodeDistrict } from "./postcode";
import type { BuyableProductId } from "./products";
import { startQuote } from "./server";
import { visitAcquisition } from "./visit";

// The Stepper lives in the journey frame now (5.4b, decision 4)
export { JOURNEY_STEPS } from "./frame";

const titles: Record<BuyableProductId, string> = { car: "Car quote", home: "Home quote" };

// What fills each shell's slot, and when (5.1, call 13). Staging only: Phase 5 reaches production
// at its release.
const arrives: Record<BuyableProductId, string> = {
  car: "This step arrives in 5.2",
  home: "This step arrives in 5.7",
};

/**
 * The car and home journey shell: their postcode, and the slot 5.2 (car) and
 * 5.7 (home) fill. On mount it starts or resumes the tab's journey and records `quote.started`
 * once per journey; a failure there is never shown, because the funnel mustn't block a quote.
 */
export function JourneyShell({
  product,
  postcode,
  customer = null,
  children,
}: {
  product: BuyableProductId;
  postcode: string;
  /** A signed-in customer's details, which seed a new journey (6.1c, decision 13) */
  customer?: FromCustomer | null;
  /** The step (5.2: car). It owns the page's h1, so the shell's heading steps aside. */
  children?: ReactNode;
}) {
  useEffect(() => {
    const journey = beginJourney(product, postcode, undefined, undefined, customer);
    if (journey.startRecorded) return;
    startQuote({
      data: {
        product,
        district: postcodeDistrict(postcode),
        journeyId: journey.journeyId,
        anonymousId: anonymousId(),
        acquisition: visitAcquisition(),
      },
    })
      .then(() => markStartRecorded(product))
      .catch(() => {
        // Rate-limited or offline: the next visit to the shell tries again
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the customer only seeds a new journey
  }, [product, postcode]);

  // A step lays out its own page (5.4b), with the postcode in its "Your car" card
  if (children) return <>{children}</>;

  return (
    <div className="quote-page">
      <header className="quote-heading">
        <p className="quote-heading__overline">{titles[product]}</p>
        <h1 className="kb-h1 quote-heading__title">Your details</h1>
        <p className="quote-heading__intro">
          Postcode: {postcode}.{" "}
          <Link to="/quote" search={{ type: product, postcode }}>
            Change<span className="kb-sr-only"> postcode</span>
          </Link>
        </p>
      </header>
      <Card padding="lg" className="quote-slot">
        <p>{arrives[product]}</p>
      </Card>
    </div>
  );
}
