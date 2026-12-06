import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "#/components/actions/Button";

import { listHeading } from "./copy";
import { FilterLink } from "./FilterLink";
import { NextStepCard, NextStepRow } from "./NextStep";
import { PhotoDialog } from "./PhotoDialog";
import { PublicReviewCard } from "./PublicReviewCard";
import { ReviewFilters } from "./ReviewFilters";
import { MentionedMost, ReviewSummary } from "./ReviewSummary";
import type {
  PublicReview,
  PublicReviewCursor,
  PublicReviewFilters,
  PublicReviewPage,
  PublicReviewSummary,
} from "./types";

import "../reviews.css";
import "./public-reviews.css";

// /reviews (6.9; frames 356:14435 to 356:14481). The first page comes in the cached HTML; "Show
// more reviews" appends the next ones here. The route remounts this when the filters change.

export interface ReviewsPageProps {
  filters: PublicReviewFilters;
  summary: PublicReviewSummary;
  page: PublicReviewPage;
  loadMore: (after: PublicReviewCursor) => Promise<PublicReviewPage>;
  onFilter: (next: PublicReviewFilters) => void;
}

export function ReviewsPage({ filters, summary, page, loadMore, onFilter }: ReviewsPageProps) {
  const [reviews, setReviews] = useState<PublicReview[]>(page.reviews);
  const [next, setNext] = useState(page.next);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [photo, setPhoto] = useState<{ review: PublicReview; index: number } | null>(null);

  // The summary follows the product filter, so a product with no reviews isn't "nothing published":
  // that keeps the filters, with "No reviews match these filters."
  const nothingPublished = summary.count === 0 && !filters.product;

  const more = async () => {
    if (!next) return;
    setLoading(true);
    setFailed(false);
    try {
      const got = await loadMore(next);
      setReviews((list) => [...list, ...got.reviews]);
      setNext(got.next);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="public-reviews">
      <h1 className="public-reviews__title">Customer reviews</h1>

      {nothingPublished ? (
        <section className="public-empty" aria-label="No reviews yet">
          <p>No reviews yet. Once customers share how Kerb went, they’ll show here.</p>
          <Link
            to="/quote"
            search={filters.product ? { type: filters.product } : {}}
            className="kb-btn kb-btn--primary"
          >
            <span>Get a quote</span>
          </Link>
        </section>
      ) : summary.count === 0 ? null : (
        <>
          <div className="public-reviews__top">
            <ReviewSummary summary={summary} filters={filters} onFilter={onFilter} />
            <NextStepCard product={filters.product} />
          </div>
          <MentionedMost summary={summary} filters={filters} onFilter={onFilter} />
        </>
      )}

      {!nothingPublished && (
        <section className="public-reviews__list" aria-labelledby="review-list-heading">
          <ReviewFilters filters={filters} onFilter={onFilter} />
          <h2 className="public-reviews__heading" id="review-list-heading">
            {listHeading(filters.product)}
          </h2>
          {reviews.length === 0 && (
            <div className="public-empty">
              <p>No reviews match these filters.</p>
              <FilterLink to={{}} onFilter={onFilter} className="kb-btn kb-btn--secondary">
                <span>Show all reviews</span>
              </FilterLink>
            </div>
          )}
          {reviews.length > 0 && (
            <ul className="public-reviews__cards">
              {reviews.map((review) => (
                <li key={review.id}>
                  <PublicReviewCard
                    review={review}
                    onPhoto={(index) => setPhoto({ review, index })}
                  />
                </li>
              ))}
            </ul>
          )}
          {failed && (
            <p className="public-reviews__error" role="alert">
              We couldn’t load more reviews. Try again.
            </p>
          )}
          {next && (
            <Button
              variant="secondary"
              className="public-reviews__more"
              loading={loading}
              onClick={more}
            >
              Show more reviews
            </Button>
          )}
        </section>
      )}

      {!nothingPublished && <NextStepRow product={filters.product} />}

      <PhotoDialog
        shownAs={photo?.review.shownAs ?? ""}
        photoIds={photo?.review.photoIds ?? []}
        index={photo?.index ?? null}
        onIndex={(index) => setPhoto((p) => (p ? { ...p, index } : p))}
        onClose={() => setPhoto(null)}
      />
    </div>
  );
}
