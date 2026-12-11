import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { useToast } from "#/components/feedback/Toaster";
import type { ReviewStatus } from "#/server/db/schema/values";

import type {
  ModerationReview,
  QueueActions,
  ReviewCounts,
  ReviewCursor,
  ReviewPage,
} from "../types";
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
  const list = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // The first page comes from the route and is replaced on every refresh; pages loaded with Show
  // more are kept across a refresh, so a decision doesn't send the admin back to the top
  const [base, setBase] = useState<ModerationReview[]>(first.reviews);
  const [extras, setExtras] = useState<ModerationReview[]>([]);
  /** undefined until Show more has been used; then the cursor it returned */
  const [moreNext, setMoreNext] = useState<ReviewPage["next"] | undefined>(undefined);
  /** The cursor each Show more page was read from */
  const [cursors, setCursors] = useState<ReviewCursor[]>([]);
  const [loading, setLoading] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  /** The card to focus once a decided card has left: its id, or null for the page heading */
  const [focusAfter, setFocusAfter] = useState<string | null | undefined>(undefined);

  useEffect(() => setBase(first.reviews), [first]);

  const reviews = [...base, ...extras.filter((e) => !base.some((b) => b.id === e.id))];
  const next = moreNext === undefined ? first.next : moreNext;

  useEffect(() => {
    if (focusAfter === undefined) return;
    const target = focusAfter
      ? list.current?.querySelector<HTMLElement>(`[data-review-heading="${focusAfter}"]`)
      : null;
    (target ?? heading.current)?.focus();
    setFocusAfter(undefined);
  }, [focusAfter, reviews.length]);

  function decided(id: string) {
    const at = reviews.findIndex((r) => r.id === id);
    const neighbour = reviews[at + 1] ?? reviews[at - 1] ?? null;
    setBase((shown) => shown.filter((r) => r.id !== id));
    setExtras((shown) => shown.filter((r) => r.id !== id));
    setFocusAfter(neighbour?.id ?? null);
    onChanged();
  }

  /**
   * Reload from a card: the route re-reads the first page, and the pages Show more loaded are read
   * again from the same cursors, so a card from page 2 comes back fresh too (final review I2)
   */
  async function reload() {
    onChanged();
    if (cursors.length === 0) return;
    try {
      const pages = await Promise.all(cursors.map((after) => actions.loadMore(status, after)));
      setExtras(pages.flatMap((p) => p.reviews));
      setMoreNext(pages.at(-1)!.next);
    } catch {
      setMoreFailed(true);
    }
  }

  async function showMore() {
    if (!next) return;
    setLoading(true);
    setMoreFailed(false);
    try {
      const page = await actions.loadMore(status, next);
      setCursors((used) => [...used, next]);
      setExtras((shown) => [...shown, ...page.reviews]);
      setMoreNext(page.next);
    } catch {
      setMoreFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="review-queue" aria-labelledby="review-queue-title">
      <h1 id="review-queue-title" className="review-queue__title" ref={heading} tabIndex={-1}>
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
              >
                {tab.label} <span className="review-queue__count">{counts[tab.status]}</span>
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
        <div className="review-queue__list" ref={list}>
          {reviews.map((review) => (
            <ModerationCard
              key={review.id}
              review={review}
              actions={actions}
              onDecided={decided}
              onPublished={() => toast({ tone: "success", title: "Review published" })}
              onReload={() => void reload()}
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
