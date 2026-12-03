import { useEffect, useState } from "react";

import { Button } from "#/components/actions/Button";
import { useToast } from "#/components/feedback/Toaster";
import type { ReviewStatus } from "#/server/db/schema/values";

import type { ModerationReview, QueueActions, ReviewCounts, ReviewPage } from "../types";
import { ModerationCard } from "./ModerationCard";
import "#/features/reviews/reviews.css";
import "./review-queue.css";

// The review queue (6.8, decisions 3–5; frames 338:11040 to 338:14150). Shared UI: the route
// passes the first page, the counts and the server calls in.

const TABS: { status: ReviewStatus; label: string }[] = [
  { status: "pending", label: "Waiting" },
  { status: "published", label: "Published" },
  { status: "rejected", label: "Rejected" },
];

const EMPTY: Record<ReviewStatus, string> = {
  pending: "No reviews waiting. New ones appear here as customers send them.",
  published: "No published reviews yet.",
  rejected: "No rejected reviews.",
};

export function ReviewQueue({
  status,
  counts,
  first,
  actions,
  onChanged,
}: {
  status: ReviewStatus;
  counts: ReviewCounts;
  first: ReviewPage;
  actions: QueueActions;
  /** Re-reads the page, the counts and the nav badge */
  onChanged: () => void;
}) {
  const toast = useToast();
  const [reviews, setReviews] = useState<ModerationReview[]>(first.reviews);
  const [next, setNext] = useState(first.next);
  const [loading, setLoading] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);

  // A fresh first page (another tab, or a reload after a decision) replaces what was shown
  useEffect(() => {
    setReviews(first.reviews);
    setNext(first.next);
  }, [first]);

  async function showMore() {
    if (!next) return;
    setLoading(true);
    setMoreFailed(false);
    try {
      const page = await actions.loadMore(status, next);
      setReviews((shown) => [
        ...shown,
        ...page.reviews.filter((r) => !shown.some((s) => s.id === r.id)),
      ]);
      setNext(page.next);
    } catch {
      setMoreFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="review-queue" aria-labelledby="review-queue-title">
      <h1 id="review-queue-title" className="review-queue__title">
        Reviews
      </h1>
      <nav className="review-queue__tabs" aria-label="Review status">
        <ul>
          {TABS.map((tab) => (
            <li key={tab.status}>
              <a
                href={`/admin/reviews?status=${tab.status}`}
                className="review-queue__tab"
                aria-current={tab.status === status ? "page" : undefined}
                aria-label={`${tab.label}, ${counts[tab.status]}`}
              >
                {tab.label}
                <span className="review-queue__count">{counts[tab.status]}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {reviews.length === 0 ? (
        <div className="review-queue__empty">
          <p>{EMPTY[status]}</p>
        </div>
      ) : (
        <div className="review-queue__list">
          {reviews.map((review) => (
            <ModerationCard
              key={review.id}
              review={review}
              actions={actions}
              onDecided={(id) => {
                setReviews((shown) => shown.filter((r) => r.id !== id));
                onChanged();
              }}
              onPublished={() => toast({ tone: "success", title: "Review published" })}
              onReload={onChanged}
            />
          ))}
        </div>
      )}

      {next && (
        <div className="review-queue__more">
          <Button variant="secondary" onClick={showMore} loading={loading}>
            Show more
          </Button>
          {moreFailed && <p role="alert">We couldn’t load more reviews. Try again.</p>}
        </div>
      )}
    </section>
  );
}

/** What a claims handler sees at /admin/reviews (frame 338:14243) */
export function NoReviewAccessCard() {
  return (
    <div className="review-queue__empty">
      <p>You don’t have access to reviews.</p>
    </div>
  );
}
