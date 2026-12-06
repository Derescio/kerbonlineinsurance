import { Link } from "@tanstack/react-router";
import { useId } from "react";

import { reviewCount } from "#/features/reviews/public/copy";
import type { PublicReview } from "#/features/reviews/public/types";
import { StarsShown } from "#/features/reviews/StarsShown";

import "#/features/reviews/reviews.css";

// The latest published reviews from different people (6.9), laid out as one featured quote on the
// brand green with the others beside it. The three are picked by date (latestPublicReviews); the
// highest rated of them is the one featured. The words come first and who said it last. Hidden
// with no reviews.

const PRODUCT_SHORT = { car: "Car", home: "Home" } as const;

function Quote({ review, featured }: { review: PublicReview; featured: boolean }) {
  const titleId = useId();
  return (
    <article
      className={featured ? "says__quote says__quote--featured" : "says__quote"}
      aria-labelledby={titleId}
    >
      <h3 className="says__title" id={titleId}>
        {review.title}
      </h3>
      <p className="says__body">{review.body}</p>
      <footer className="says__by">
        <StarsShown rating={review.rating} size={featured ? 20 : 16} />
        <p className="says__who">
          <span className="says__name">{review.shownAs}</span>
          <span>{PRODUCT_SHORT[review.product]} insurance · Verified Kerb demo customer</span>
        </p>
      </footer>
    </article>
  );
}

/** The highest rated first, ties kept in date order */
function featuredFirst(reviews: PublicReview[]): PublicReview[] {
  const top = reviews.reduce((best, r) => (r.rating > best.rating ? r : best), reviews[0]!);
  return [top, ...reviews.filter((r) => r !== top)];
}

export function WhatCustomersSay({ reviews, count }: { reviews: PublicReview[]; count?: number }) {
  if (reviews.length === 0) return null;
  const [featured, ...rest] = featuredFirst(reviews.slice(0, 3));
  return (
    <section className="band says" aria-labelledby="what-customers-say">
      <div className="site-container says__inner">
        <div className="says__head">
          <h2 className="says__heading" id="what-customers-say">
            What customers say
          </h2>
          <Link to="/reviews" className="says__all">
            {count ? `See all ${reviewCount(count)}` : "See all reviews"}
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M3 8h10M9 4l4 4-4 4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
        </div>
        <ul className={rest.length > 0 ? "says__grid" : "says__grid says__grid--single"}>
          <li className="says__lead">
            <Quote review={featured!} featured />
          </li>
          {rest.map((review) => (
            <li key={review.id}>
              <Quote review={review} featured={false} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
