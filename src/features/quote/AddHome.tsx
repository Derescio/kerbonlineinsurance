import { useState, type ReactNode } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import { Input } from "#/components/forms/Input";
import { formatPounds } from "#/features/rating/money";

import { useCoverPrice, type CoverMoves } from "./ChooseCover";
import { composeCover, TIERS, usableCover } from "./cover";
import { homeSummary } from "./HomeQuote";
import { DEFAULT_COVER, type Journey } from "./journey-store";
import { useReadyHome } from "./ready-home";
import { JourneyPage, StepNav } from "./page-kit";
import { normalisePostcode, postcodeError } from "./postcode";
import { StepHeading } from "./step-kit";

// "Add home insurance to your car quote?" (5.5, decision 11; screen 21, 230:1434, in 5.4b's frame),
// after Choose cover. The car quote is "kept", not "saved": it's saved at the gate (5.6), which
// "Continue with car only" goes to. The footnote shows the bundle saving that v1 keeps. "Add home
// insurance" starts the home journey bundled with this car (5.7b, decision 2).

const whole = (pence: number) => formatPounds(pence).replace(".00", "");

export function AddHome({
  journey,
  aside,
  onBack,
  onCarOnly,
  onAddHome,
  ...moves
}: {
  journey: Journey;
  aside: ReactNode;
  /** "Back to car quote": Choose cover */
  onBack: () => void;
  /** "Continue with car only": the gate (5.6, decision 2) */
  onCarOnly: () => void;
  /** "Add home insurance" with a valid postcode (5.7b, decision 2) */
  onAddHome: (postcode: string) => void;
} & CoverMoves) {
  const { result } = useCoverPrice("car", journey, moves);
  const [postcode, setPostcode] = useState(journey.postcode);
  const [error, setError] = useState<string | null>(null);
  // A finished home quote in the tab: the card shows it (Damion's preview check, 17 Nov 2026)
  const readyHome = useReadyHome();

  // With the home answered too, there's nothing left to get: the heading says both are ready
  const heading = readyHome ? (
    <StepHeading
      overline="Your car quote / Your home quote"
      title="Your car and home quotes are ready"
      intro="See them side by side with the saving for having both. You can still buy car insurance on its own."
    />
  ) : (
    <StepHeading
      overline="Your car quote / Add another policy"
      title="Add home insurance to your car quote?"
      intro="We’ll keep your car quote while you get a home quote. You can still buy car insurance on its own."
    />
  );

  if (result?.status !== "quoted") {
    return (
      <JourneyPage heading={heading} aside={aside}>
        <Card padding="lg" className="quote-slot">
          <p role="status">Working out your price&hellip;</p>
        </Card>
        <StepNav onBack={onBack} backLabel="Back to car quote" />
      </JourneyPage>
    );
  }

  const chosen = usableCover(result, journey.cover ?? DEFAULT_COVER);
  const composed = composeCover(result, chosen.coverLevel, chosen.addons)!;
  const monthly = journey.payment === "monthly";
  const car = journey.vehicle;
  const main = journey.mainDriver;
  const annual = `${formatPounds(composed.totalPence)} a year`;
  const payments = `12 payments of ${formatPounds(composed.monthlyPaymentPence)}`;

  function addHome() {
    const valid = normalisePostcode(postcode);
    setError(valid ? null : postcodeError);
    if (valid) onAddHome(valid);
  }

  return (
    <JourneyPage heading={heading} aside={aside}>
      <Card padding="lg" as="section" className="quote-addhome__car" aria-labelledby="car-heading">
        <Badge tone="success" dot>
          Your car quote
        </Badge>
        <Icon name="car" size={22} />
        <h2 id="car-heading" className="kb-h3">
          {car ? `${car.make} ${car.model} ${car.variant}` : "Your car"}
        </h2>
        <p className="quote-outcome__meta">
          {[
            car?.demoPlate,
            TIERS[chosen.coverLevel].name,
            main && `${main.firstName} ${main.lastName}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <div className="quote-addhome__price">
          <div>
            <p className="quote-addhome__amount">{monthly ? `${payments}` : annual}</p>
            <p className="quote-outcome__meta">
              Or {monthly ? annual : payments} · Includes Insurance Premium Tax
            </p>
          </div>
          <div>
            <p className="quote-outcome__meta">Total excess</p>
            <p className="quote-addhome__excess">
              {whole(composed.compulsoryExcessPence + composed.voluntaryExcessPence)}
            </p>
          </div>
        </div>
      </Card>

      {readyHome ? (
        <Card
          padding="lg"
          as="section"
          className="quote-addhome__home"
          aria-labelledby="home-heading"
        >
          <Badge tone="success" dot>
            Your home quote
          </Badge>
          <Icon name="house" size={22} />
          <h2 id="home-heading" className="kb-h3">
            Your home quote is ready
          </h2>
          <p className="quote-outcome__name">{homeSummary(readyHome).address}</p>
          <p className="quote-outcome__meta">
            {readyHome.postcode} · {TIERS[(readyHome.cover ?? DEFAULT_COVER).coverLevel].name} cover
          </p>
          <p>See your car and home side by side, with the saving for having both.</p>
          <Button variant="accent" onClick={() => onAddHome(readyHome.postcode)}>
            See both together
          </Button>
        </Card>
      ) : (
        <Card
          padding="lg"
          as="section"
          className="quote-addhome__home"
          aria-labelledby="home-heading"
        >
          <Icon name="house" size={22} />
          <h2 id="home-heading" className="kb-h3">
            Bundle and save: get a home quote
          </h2>
          <Input
            label="Home postcode"
            hint="Carried over from your quote. Change it if the home is elsewhere."
            error={error ?? undefined}
            value={postcode}
            autoComplete="postal-code"
            onChange={(e) => setPostcode(e.target.value)}
          />
          <p>
            Next: confirm your property, contents and security, then past claims. We&rsquo;ll keep
            your car quote while you answer.
          </p>
          <Button variant="accent" onClick={addHome}>
            Add home insurance
          </Button>
        </Card>
      )}

      <p className="quote-addhome__note">
        Car and home are separate policies, each assessed on its own. Insure both with us and save{" "}
        {Math.round(result.bundleDiscountRate * 100)}% on the combined premiums. If one is referred
        or declined, you can still buy the other.
      </p>
      <StepNav
        onBack={onBack}
        backLabel="Back to car quote"
        next={
          <Button variant="secondary" onClick={onCarOnly}>
            Continue with car only
          </Button>
        }
      />
    </JourneyPage>
  );
}
