import { STAR_PATH } from "./StarRating";

// A rating to read, not to choose (Figma Rating / 5 Stars 104:2502): small stars, one image

export function StarsShown({ rating, size = 18 }: { rating: number | null; size?: number }) {
  return (
    <span
      className="review-stars"
      role="img"
      aria-label={rating === null ? "No rating" : `${rating} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((score) => (
        <svg
          key={score}
          width={size}
          height={size}
          viewBox="0 0 54 54"
          aria-hidden="true"
          className={
            rating !== null && score <= rating
              ? "review-stars__star review-stars__star--on"
              : "review-stars__star"
          }
        >
          <path d={STAR_PATH} />
        </svg>
      ))}
    </span>
  );
}
