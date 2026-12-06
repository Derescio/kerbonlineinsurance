import { Select } from "#/components/forms/Select";
import { reviewTags, type ReviewTag } from "#/server/db/schema/values";

import { REVIEW_TAG_LABELS } from "../schema";
import { PRODUCT_TABS } from "./copy";
import { FilterLink } from "./FilterLink";
import type { PublicReviewFilters, StarCount } from "./types";

// Product, stars and tag (6.9; frame 356:14657). Each change keeps the other filters.

const STAR_OPTIONS = [
  { value: "", label: "Any" },
  ...([5, 4, 3, 2, 1] as const).map((n) => ({
    value: String(n),
    label: n === 1 ? "1 star" : `${n} stars`,
  })),
];
const TAG_OPTIONS = [
  { value: "", label: "Any" },
  ...reviewTags.map((tag) => ({ value: tag, label: REVIEW_TAG_LABELS[tag] })),
];

export function ReviewFilters({
  filters,
  onFilter,
}: {
  filters: PublicReviewFilters;
  onFilter: (next: PublicReviewFilters) => void;
}) {
  return (
    <div className="public-filters">
      <nav className="public-filters__product" aria-labelledby="product-filter">
        <p className="public-filters__label" id="product-filter">
          Product
        </p>
        <ul className="kb-tabs kb-tabs--underline">
          {PRODUCT_TABS.map((tab) => {
            const product = tab.id === "all" ? undefined : tab.id;
            return (
              <li key={tab.id}>
                <FilterLink
                  to={{ ...filters, product }}
                  onFilter={onFilter}
                  className="kb-tab"
                  current={filters.product === product}
                >
                  {tab.label}
                </FilterLink>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="public-filters__selects">
        <Select
          label="Stars"
          options={STAR_OPTIONS}
          value={filters.stars ? String(filters.stars) : ""}
          onChange={(e) =>
            onFilter({
              ...filters,
              stars: e.target.value ? (Number(e.target.value) as StarCount) : undefined,
            })
          }
        />
        <Select
          label="Tag"
          options={TAG_OPTIONS}
          value={filters.tag ?? ""}
          onChange={(e) =>
            onFilter({ ...filters, tag: (e.target.value || undefined) as ReviewTag | undefined })
          }
        />
      </div>
    </div>
  );
}
