import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import { wholePounds } from "#/features/account/policy-labels";
import type { SubmittedView } from "#/server/data/claims";

// The Submitted page (6.5, decision 9; Figma 293:13845, 293:14094): the reference and what happens
// next. No stepper, and no "What happens next" timeline: "Track your claim" opens 6.6's claim page.

export function SubmittedPage({ claim }: { claim: SubmittedView }) {
  return (
    <div className="claims claims__step claims__submitted">
      <span className="claims__success" aria-hidden="true">
        <Icon name="check" size={30} />
      </span>
      <header className="claims__head">
        <p className="claims__eyebrow">Claim {claim.reference}</p>
        <h1 className="account__title">We’ve received your claim</h1>
        <p className="claims__lede">
          We’ll email you at each step. An assessor normally reviews it within 1–2 working days.
        </p>
      </header>
      <Card
        as="section"
        variant="outline"
        aria-labelledby="submitted-summary"
        className="claims__review-card"
      >
        <h2 id="submitted-summary" className="claims__h3">
          Claim summary
        </h2>
        <dl className="claims__rows">
          <div className="claims__row">
            <dt>Expected review</dt>
            <dd>1–2 working days</dd>
          </div>
          <div className="claims__row">
            <dt>Your excess</dt>
            <dd>{wholePounds(claim.excessPence)}</dd>
          </div>
        </dl>
      </Card>
      <div className="claims__actions">
        <a
          href={`/account/claims/${claim.reference}`}
          className="kb-btn kb-btn--accent kb-btn--lg claims__back"
        >
          <span>Track your claim</span>
        </a>
        <a href="/account/claims" className="kb-btn kb-btn--secondary kb-btn--lg claims__back">
          <span>Back to claims</span>
        </a>
      </div>
    </div>
  );
}
