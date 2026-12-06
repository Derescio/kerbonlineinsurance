import { REVIEW_TAG_LABELS } from "../schema";
import { StarsShown } from "../StarsShown";
import { reviewCount, spreadScope, VERIFIED_LINE } from "./copy";
import { FilterLink } from "./FilterLink";
import type { PublicReviewFilters, PublicReviewSummary, StarCount } from "./types";

// The average, the spread and the tags mentioned most (6.9; frame 356:14554 and 356:14641). The
// summary follows the product filter only; each star and tag link narrows the list.

const STARS: StarCount[] = [5, 4, 3, 2, 1];

export function ReviewSummary({
  summary,
  filters,
  onFilter,
}: {
  summary: PublicReviewSummary;
  filters: PublicReviewFilters;
  onFilter: (next: PublicReviewFilters) => void;
}) {
  return (
    <section className="public-summary" aria-label="Rating summary">
      <div className="public-summary__top">
        <div className="public-summary__score">
          <p className="public-summary__average">{summary.average?.toFixed(1)}</p>
          <StarsShown rating={Math.round(summary.average ?? 0)} size={20} />
          <p className="public-summary__count">from {reviewCount(summary.count)}</p>
          <p className="public-summary__source">From Kerb demo customers</p>
        </div>
        <div className="public-summary__spread">
          <h2 className="public-summary__label">Ratings spread {spreadScope(filters.product)}</h2>
          <ul>
            {STARS.map((n) => {
              const count = summary.stars[n];
              const share = summary.count ? (count / summary.count) * 100 : 0;
              return (
                <li key={n}>
                  <FilterLink
                    to={{ ...filters, stars: n }}
                    onFilter={onFilter}
                    className="public-spread"
                    current={filters.stars === n}
                  >
                    <span className="public-spread__stars">
                      {n}★<span className="kb-sr-only"> {reviewCount(count)}</span>
                    </span>
                    <span className="public-spread__bar" aria-hidden="true">
                      <span style={{ width: `${share}%` }} />
                    </span>
                    <span className="public-spread__count" aria-hidden="true">
                      {count}
                    </span>
                  </FilterLink>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <p className="public-summary__note">{VERIFIED_LINE}</p>
    </section>
  );
}

export function MentionedMost({
  summary,
  filters,
  onFilter,
}: {
  summary: PublicReviewSummary;
  filters: PublicReviewFilters;
  onFilter: (next: PublicReviewFilters) => void;
}) {
  if (summary.tags.length === 0) return null;
  return (
    <section className="public-mentioned" aria-labelledby="mentioned-most">
      <h2 id="mentioned-most">Mentioned most</h2>
      <ul>
        {summary.tags.map(({ tag, count }) => (
          <li key={tag}>
            <FilterLink
              to={{ ...filters, tag }}
              onFilter={onFilter}
              className="public-mentioned__tag"
              current={filters.tag === tag}
            >
              {REVIEW_TAG_LABELS[tag]} {count}
            </FilterLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
