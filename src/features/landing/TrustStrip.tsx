import { Link } from "@tanstack/react-router";

import { reviewCount } from "#/features/reviews/public/copy";
import { StarsShown } from "#/features/reviews/StarsShown";

import "#/features/reviews/reviews.css";

// Kerb is fictional, so nothing here may look like a real review score, customer count or regulator
// number (plan/README.md, working rules). The first stat is the real average of published reviews
// from Kerb demo customers (6.9), and stays "Reviews coming soon" until there is one.
const stats = [
  { value: "Fast claims", caption: "Average time to a claim decision" },
  { value: "7-day support", caption: "UK team, 7 days a week" },
];

export interface TrustRating {
  average: number;
  count: number;
}

/** Trust strip (Figma 54:1994 web, 103:5588 tablet, 103:5648 mobile; rating 356:14459, 356:14485) */
export function TrustStrip({ rating = null }: { rating?: TrustRating | null }) {
  return (
    <section className="trust" aria-label="Kerb at a glance">
      <ul className="site-container trust__list">
        {rating ? (
          <li className="trust__stat trust__stat--rating">
            <Link to="/reviews" className="trust__rating">
              <span className="trust__value trust__score">
                {rating.average.toFixed(1)}
                <span className="kb-sr-only"> out of 5.</span>
                <span aria-hidden="true">
                  <StarsShown rating={Math.round(rating.average)} size={22} />
                </span>
              </span>
              <span className="trust__caption">
                {reviewCount(rating.count)} from verified Kerb demo{" "}
                <span className="trust__nowrap">
                  customers
                  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                    <path
                      d="M3 8h10M9 4l4 4-4 4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              </span>
            </Link>
          </li>
        ) : (
          <li className="trust__stat">
            <p className="trust__value">Reviews coming soon</p>
            <p className="trust__caption">Ratings from real Kerb customers will show here.</p>
          </li>
        )}
        {stats.map((stat) => (
          <li key={stat.value} className="trust__stat">
            <p className="trust__value">{stat.value}</p>
            <p className="trust__caption">{stat.caption}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
