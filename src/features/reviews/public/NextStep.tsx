import { Link } from "@tanstack/react-router";

import { retrieveQuoteLink } from "#/components/site/links";
import { cx } from "#/lib/cx";

import { quoteLabel } from "./copy";
import type { PublicProduct } from "./types";

// Where a reader goes next (6.9; frames 356:14599 and 356:14863): a quote for the product they're
// reading about, or a quote they saved.

function QuoteButtons({ product, card }: { product?: PublicProduct; card: boolean }) {
  return (
    <div className={card ? "public-next__stack" : "public-next__row"}>
      <Link
        to="/quote"
        search={product ? { type: product } : {}}
        className={cx("kb-btn", card ? "kb-btn--accent" : "kb-btn--primary")}
      >
        <span>{quoteLabel(product)}</span>
      </Link>
      <a href={retrieveQuoteLink.href} className="kb-btn kb-btn--secondary">
        <span>Retrieve a saved quote</span>
      </a>
    </div>
  );
}

/** The dark "Ready when you are" card beside the summary */
export function NextStepCard({ product }: { product?: PublicProduct }) {
  return (
    <aside className="public-next" aria-labelledby="ready-when-you-are">
      <h2 id="ready-when-you-are">Ready when you are</h2>
      <QuoteButtons product={product} card />
    </aside>
  );
}

/** The same two buttons after the list */
export function NextStepRow({ product }: { product?: PublicProduct }) {
  return <QuoteButtons product={product} card={false} />;
}
