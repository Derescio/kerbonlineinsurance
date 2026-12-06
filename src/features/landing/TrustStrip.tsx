import { Link } from "@tanstack/react-router";

import { reviewCount } from "#/features/reviews/public/copy";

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
            <p className="trust__value">
              <Link to="/reviews" className="trust__rating">
                {rating.average.toFixed(1)} ★ from {reviewCount(rating.count)}
              </Link>
            </p>
            <p className="trust__caption">From verified Kerb demo customers</p>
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
