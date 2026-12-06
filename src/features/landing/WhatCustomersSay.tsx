import { Link } from "@tanstack/react-router";
import { useId } from "react";

import { PRODUCT_LABELS } from "#/features/reviews/public/copy";
import type { PublicReview } from "#/features/reviews/public/types";
import { StarsShown } from "#/features/reviews/StarsShown";

import "#/features/reviews/reviews.css";

// The three latest published reviews (6.9; frames 356:14464 web, 356:14490 mobile). Shorter than
// /reviews' cards: no tags or photos, and the text cut with "Read more". Hidden with no reviews.

function LandingReview({ review }: { review: PublicReview }) {
  const titleId = useId();
  return (
    <article className="says__card" aria-labelledby={titleId}>
      <p className="says__name">{review.shownAs}</p>
      <p className="says__verified">Verified Kerb demo customer</p>
      <p className="says__product">{PRODUCT_LABELS[review.product]}</p>
      <StarsShown rating={review.rating} size={18} />
      <h3 className="says__title" id={titleId}>
        {review.title}
      </h3>
      <p className="says__body">{review.body}</p>
      <Link to="/reviews" className="says__more">
        Read more<span className="kb-sr-only"> of {review.shownAs}’s review</span>
      </Link>
    </article>
  );
}

export function WhatCustomersSay({ reviews }: { reviews: PublicReview[] }) {
  if (reviews.length === 0) return null;
  return (
    <section className="band says" aria-labelledby="what-customers-say">
      <div className="site-container says__inner">
        <h2 className="says__heading" id="what-customers-say">
          What customers say
        </h2>
        <ul className="says__list">
          {reviews.map((review) => (
            <li key={review.id}>
              <LandingReview review={review} />
            </li>
          ))}
        </ul>
        <Link to="/reviews" className="kb-btn kb-btn--secondary says__all">
          <span>See all reviews</span>
        </Link>
      </div>
    </section>
  );
}
