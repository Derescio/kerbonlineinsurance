import { NoReviewAccessCard } from "./ReviewQueue";

// /admin/reviews for someone without reviews.moderate (6.8, decision 1; frame 338:14243)

export function NoReviewAccess() {
  return (
    <section className="review-queue" aria-labelledby="review-queue-title">
      <h1 id="review-queue-title" className="review-queue__title">
        Reviews
      </h1>
      <NoReviewAccessCard />
    </section>
  );
}
