import { reviewTags, type ReviewTag } from "#/server/db/schema/values";

// Title ideas (6.7b, decisions 1, 2 and 6; Figma 330:10181): starting points for the title, matched
// to the stars and the tags. Tapping one fills the title box; the customer can change it.

type Band = "low" | "middle" | "high";
type Pair = readonly [string, string];

export const TITLE_IDEAS: Record<ReviewTag, Record<Band, Pair>> = {
  price: {
    low: ["Too expensive for what you get", "Price higher than I hoped"],
    middle: ["Fair price, nothing special", "Price was about what I expected"],
    high: ["Great price for the cover", "Cheaper than I expected"],
  },
  buying_online: {
    low: ["Buying online was a struggle", "The online form was confusing"],
    middle: ["Buying online was OK", "Took a bit longer than I hoped"],
    high: ["Easy to buy online", "Covered in a few minutes"],
  },
  customer_service: {
    low: ["Hard to get help", "Slow to reply"],
    middle: ["Service was fine", "Got there in the end"],
    high: ["Helpful, friendly service", "Quick replies when I needed help"],
  },
  making_changes: {
    low: ["Making a change was hard work", "Changes cost more than expected"],
    middle: ["Updating my policy was OK", "Changes took some effort"],
    high: ["Changes made in minutes", "Easy to update my policy"],
  },
  claims: {
    low: ["Claim took too long", "Claim was a struggle"],
    middle: ["Claim took a while but got sorted", "Claim was OK"],
    high: ["Claim sorted fast", "Claim handled well"],
  },
  renewal: {
    low: ["Renewal price jumped", "Renewal was a hassle"],
    middle: ["Renewal was OK", "Renewal price could be better"],
    high: ["Renewal was painless", "Fair price at renewal"],
  },
};

export const GENERAL_IDEAS: Record<Band, Pair> = {
  low: ["Not what I expected", "Wouldn’t recommend"],
  middle: ["Does the job", "Good, with room to improve"],
  high: ["Really happy with Kerb", "Would recommend"],
};

const MAX_IDEAS = 3;

function bandOf(rating: number): Band {
  if (rating <= 2) return "low";
  if (rating === 3) return "middle";
  return "high";
}

/** Up to 3 ideas: each tag's first, then each tag's second, then the general ones */
export function titleIdeas(rating: number | null, tags: readonly ReviewTag[]): string[] {
  if (rating === null) return [];
  const band = bandOf(rating);
  const picked = reviewTags.filter((tag) => tags.includes(tag));
  const ideas = [
    ...picked.map((tag) => TITLE_IDEAS[tag][band][0]),
    ...picked.map((tag) => TITLE_IDEAS[tag][band][1]),
    ...(picked.length >= MAX_IDEAS ? [] : GENERAL_IDEAS[band]),
  ];
  return ideas.slice(0, MAX_IDEAS);
}
