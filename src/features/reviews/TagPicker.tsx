import { Tag } from "#/components/display/Tag";
import { reviewTags, type ReviewTag } from "#/server/db/schema/values";

import { REVIEW_TAG_LABELS } from "./schema";

// What the review is about (6.7, decision 4; Figma 320:7646): the six tags as toggle buttons

export function TagPicker({
  value,
  onChange,
}: {
  value: ReviewTag[];
  onChange: (tags: ReviewTag[]) => void;
}) {
  return (
    <div role="group" aria-labelledby="review-tags-label" className="review__field">
      <p id="review-tags-label" className="review__label">
        What’s your review about? (optional)
      </p>
      <div className="review__tags">
        {reviewTags.map((tag) => {
          const selected = value.includes(tag);
          return (
            <Tag
              key={tag}
              selected={selected}
              onClick={() =>
                onChange(
                  selected
                    ? value.filter((t) => t !== tag)
                    : reviewTags.filter((t) => t === tag || value.includes(t)),
                )
              }
            >
              {REVIEW_TAG_LABELS[tag]}
            </Tag>
          );
        })}
      </div>
    </div>
  );
}
