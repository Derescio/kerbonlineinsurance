import { useId } from "react";

import { Tag } from "#/components/display/Tag";
import { longDate } from "#/features/claims/claim-page-model";

import { REVIEW_TAG_LABELS } from "../schema";
import { StarsShown } from "../StarsShown";
import { PRODUCT_LABELS } from "./copy";
import type { PublicReview } from "./types";

// One published review (6.9; frame 356:14689). Its title and text are plain text, never HTML: the
// body keeps the customer's line breaks with CSS.

export function PublicReviewCard({
  review,
  onPhoto,
}: {
  review: PublicReview;
  /** Opens the photo dialog at this photo */
  onPhoto: (index: number) => void;
}) {
  const titleId = useId();
  const total = review.photoIds.length;
  return (
    <article className="public-review" aria-labelledby={titleId}>
      <div className="public-review__who">
        <div>
          <p className="public-review__name">{review.shownAs}</p>
          <p className="public-review__verified">Verified Kerb demo customer</p>
        </div>
        <p className="public-review__meta">
          {PRODUCT_LABELS[review.product]} · {longDate(review.publishedAt)}
        </p>
      </div>
      <StarsShown rating={review.rating} size={20} />
      <h3 className="public-review__title" id={titleId}>
        {review.title}
      </h3>
      <p className="public-review__body">{review.body}</p>
      {review.tags.length > 0 && (
        <ul className="public-review__tags" aria-label="Tags">
          {review.tags.map((tag) => (
            <li key={tag}>
              <Tag>{REVIEW_TAG_LABELS[tag]}</Tag>
            </li>
          ))}
        </ul>
      )}
      {total > 0 && (
        <ul className="public-review__photos" aria-label="Photos">
          {review.photoIds.map((id, i) => (
            <li key={id}>
              <button
                type="button"
                className="public-review__thumb"
                aria-label={`Open photo ${i + 1} of ${total} from ${review.shownAs}’s review`}
                onClick={() => onPhoto(i)}
              >
                <img src={`/media/r/${id}/thumb`} alt="" loading="lazy" width={96} height={80} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
