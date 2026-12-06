import type { ReactNode } from "react";

import { reviewsHref } from "./search";
import type { PublicReviewFilters } from "./types";

/**
 * A link to /reviews with other filters: a real href, so it works before hydration and can be
 * opened in a new tab; a plain click hands the filters to the route instead of reloading.
 */
export function FilterLink({
  to,
  onFilter,
  className,
  current,
  children,
}: {
  to: PublicReviewFilters;
  onFilter: (next: PublicReviewFilters) => void;
  className?: string;
  current?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={reviewsHref(to)}
      className={className}
      aria-current={current ? "true" : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onFilter(to);
      }}
    >
      {children}
    </a>
  );
}
