import { Link } from "@tanstack/react-router";

import { Badge } from "#/components/display/Badge";
import { Card } from "#/components/display/Card";

// After sending (6.7, decision 7; Figma 319:10692): the form gives way to this card, and the page
// heading becomes "Thanks for your review"

export function ReviewThanks({ reference }: { reference: string }) {
  return (
    <Card padding="lg" className="review__card review__thanks">
      <Badge tone="info" dot className="review__badge">
        Waiting for checks
      </Badge>
      <p className="review__text">
        We check every review before it appears on our site. You can edit it from your policy page.
      </p>
      <div className="review__thanks-actions">
        <Link
          to="/account/policies/$reference"
          params={{ reference }}
          className="kb-btn kb-btn--primary kb-btn--lg"
        >
          Back to your policy
        </Link>
        <Link to="/account" className="kb-btn kb-btn--secondary kb-btn--lg">
          Back to overview
        </Link>
      </div>
    </Card>
  );
}
