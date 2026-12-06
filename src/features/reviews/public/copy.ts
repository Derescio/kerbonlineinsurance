import type { PublicProduct } from "./types";

// Words /reviews and the landing page share (6.9)

export const PRODUCT_LABELS: Record<PublicProduct, string> = {
  car: "Car insurance",
  home: "Home insurance",
};

export const PRODUCT_TABS: { id: "all" | PublicProduct; label: string }[] = [
  { id: "all", label: "All" },
  { id: "car", label: "Car" },
  { id: "home", label: "Home" },
];

/** "All reviews", "Car reviews", "Home reviews" */
export const listHeading = (product?: PublicProduct) =>
  product === "car" ? "Car reviews" : product === "home" ? "Home reviews" : "All reviews";

/** "· all reviews", "· car reviews", "· home reviews" */
export const spreadScope = (product?: PublicProduct) => `· ${product ?? "all"} reviews`;

export const quoteLabel = (product?: PublicProduct) =>
  product ? `Get a ${product} quote` : "Get a quote";

/** "1 review", "128 reviews" */
export const reviewCount = (n: number) => `${n} ${n === 1 ? "review" : "reviews"}`;

export const VERIFIED_LINE =
  "Every review here is from a verified Kerb demo customer. We publish low ratings too.";
