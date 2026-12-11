import { Link } from "@tanstack/react-router";

import { Badge } from "#/components/display/Badge";
import { Card } from "#/components/display/Card";
import { Tag } from "#/components/display/Tag";
import type { ReviewSummary } from "#/server/data/review-rows";

import { reviewStatusLine } from "./review-model";
import { REVIEW_TAG_LABELS } from "./schema";
import { StarsShown } from "./StarsShown";

import "./reviews.css";

// "Your review" on the policy page (6.7, decision 8; Figma 323:9924–323:11448): an invitation
// before there's a review, then the review with where it stands. Text is plain, cut to two lines.

export function YourReviewCard({
  reference,
  review,
  shownAs,
}: {
  reference: string;
  review: ReviewSummary | null;
  /** "Jane C." */
  shownAs: string;
}) {
  const link = (label: string) => (
    <Link
      to="/account/policies/$reference/review"
      params={{ reference }}
      className="kb-btn kb-btn--secondary kb-btn--md review-card__action"
    >
      {label}
    </Link>
  );

  if (!review) {
    return (
      <Card padding="md" as="section" className="review-card" aria-labelledby="your-review-title">
        <h2 id="your-review-title" className="review-card__title">
          Your review
        </h2>
        <p className="review-card__text">How’s your cover going? Tell other customers.</p>
        {link("Leave a review")}
      </Card>
    );
  }

  const status = reviewStatusLine(review);
  return (
    <Card padding="md" as="section" className="review-card" aria-labelledby="your-review-title">
      <h2 id="your-review-title" className="review-card__title">
        Your review
      </h2>
      <Badge tone={status.tone} dot className="review-card__badge">
        {status.label}
      </Badge>
      <StarsShown rating={review.rating} />
      {review.tags.length > 0 ? (
        <div className="review-card__tags">
          {review.tags.map((tag) => (
            <Tag key={tag} selected>
              {REVIEW_TAG_LABELS[tag]}
            </Tag>
          ))}
        </div>
      ) : null}
      <h3 className="review-card__heading">{review.title}</h3>
      <p className="review-card__body">{review.body}</p>
      <p className="review-card__small">{shownAs} · Verified Kerb demo customer</p>
      {status.detail ? <p className="review-card__reason">{status.detail}</p> : null}
      {review.status === "published" ? (
        <p className="review-card__small">Editing sends it for checks again.</p>
      ) : null}
      {link(review.status === "rejected" ? "Edit and resend" : "Edit review")}
    </Card>
  );
}
