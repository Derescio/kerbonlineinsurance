import { Link } from "@tanstack/react-router";

import { Card } from "#/components/display/Card";
import type { ReviewPrompt } from "#/server/data/reviews";

import { StarsShown } from "./StarsShown";

import "./reviews.css";

// "Leave a review" on the Overview (6.7, decision 9; Figma 323:9628–323:9748): shown while an
// active policy has no review, naming the longest-held one. It goes once they write one.

export function LeaveReviewCard({ prompt }: { prompt: ReviewPrompt }) {
  return (
    <Card padding="lg" as="section" className="leave-review" aria-labelledby="leave-review-title">
      <div className="leave-review__main">
        <h2 id="leave-review-title" className="leave-review__title">
          How are we doing?
        </h2>
        <p className="leave-review__text">
          Tell other customers what it’s like to be insured with Kerb.
        </p>
        <p className="leave-review__policy">{prompt.policyLine}</p>
      </div>
      <div className="leave-review__side">
        <span aria-hidden="true">
          <StarsShown rating={null} size={16} />
        </span>
        <Link
          to="/account/policies/$reference/review"
          params={{ reference: prompt.reference }}
          className="kb-btn kb-btn--primary kb-btn--lg"
        >
          Leave a review
        </Link>
      </div>
    </Card>
  );
}
