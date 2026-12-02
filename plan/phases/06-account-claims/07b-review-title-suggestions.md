# 6.7b Review title ideas

**Status:** done (idea from Damion's preview check of 6.7, 2 Dec 2026; chips chosen over a dropdown or placeholder, 2 Dec 2026; Damion sent the frames as the go-ahead, 2 Dec 2026; E2E passed locally on `dev`, 2 Dec 2026; Damion's preview check pending)
**Phase:** 06-account-claims

## Goal

On the review page, once the customer has picked their stars, show up to three title ideas as chips under "Give it a title". The ideas match the stars and the tags they chose. Tapping one fills the title box. They can keep it, change it or ignore it.

**Why:** on the 6.7 preview, Damion picked his tags and then stopped at an empty title box. The tags already say what the review is about, so the page can offer a starting point. Damion's condition is that the UX stays smooth.

## What exists already

- **The review page** ([ReviewPage.tsx](../../../src/features/reviews/ReviewPage.tsx)), from top to bottom: the stars ([StarRating.tsx](../../../src/features/reviews/StarRating.tsx)), the tags ([TagPicker.tsx](../../../src/features/reviews/TagPicker.tsx), toggle buttons read as pressed), "Give it a title" (an input, 3–80 characters, trimmed), "Your review", photos, Turnstile, then Send.
- **Tags and ratings** ([schema.ts](../../../src/features/reviews/schema.ts)): `reviewTags` in list order (price, buying online, customer service, making changes, claims, renewal), `REVIEW_TAG_LABELS` and `RATING_WORDS`.
- **No server change is needed.** The ideas are text the browser fills in, and the title is saved and checked exactly as in 6.7.

## Decisions

1. **When the chips show:** only after a star rating is picked, because an idea that contradicts the stars is worse than none. Before that, nothing shows: no placeholder and no hint.
2. **Which ideas:** each tag has two ideas for each band of stars: low (1–2), middle (3) and high (4–5). There are also general ideas for when there aren't enough tags.
   - Up to 3 chips are shown, chosen in this order:
     1. the first idea of each selected tag, in the tag list's order;
     2. then the second idea of each selected tag;
     3. then the general ideas for the band.
   - With no tags there are 2 chips, both general.
   - The chips update straight away when the stars or tags change.
3. **Tapping a chip:**
   - It puts its text in the title box and clears any title error.
   - **Focus stays on the chip.** It doesn't jump to the box, so a phone keyboard doesn't open just because someone accepted an idea.
   - The chip that matches the title shows as pressed (`aria-pressed`). That's the visible feedback, and screen readers read it too.
   - Tapping another chip replaces the title. The customer chose to tap, so nothing they typed is lost without them asking.
4. **When the chips hide:**
   - Once the customer types in the title box, the chips go and stay gone while their own title is there.
   - If they clear the box, the chips come back.
   - A title that came from a chip keeps the chips showing, even after the stars or tags change. The title is never rewritten on its own: a new rating offers new chips, and the customer decides.
   - **On the edit page** the saved title counts as their own, so the chips start hidden.
5. **Look:** a small "Title ideas" label (13px, semibold, muted; Damion changed it from the frames' "Ideas" at regular weight on the preview, 2 Dec 2026), then the chips in a row that wraps (8px gaps), under the title field and its error, as the frames draw it. They reuse the tag chips' outline style, so the page doesn't gain a new component look. They appear without animation, so there's no movement to switch off for reduced motion.
6. **The wording** lives in `src/features/reviews/title-ideas.ts`. Every idea is 3–80 characters, in sentence case, with no full stop:

   | Tag | Low (1–2 stars) | Middle (3) | High (4–5) |
   |---|---|---|---|
   | Price | Too expensive for what you get · Price higher than I hoped | Fair price, nothing special · Price was about what I expected | Great price for the cover · Cheaper than I expected |
   | Buying online | Buying online was a struggle · The online form was confusing | Buying online was OK · Took a bit longer than I hoped | Easy to buy online · Covered in a few minutes |
   | Customer service | Hard to get help · Slow to reply | Service was fine · Got there in the end | Helpful, friendly service · Quick replies when I needed help |
   | Making changes | Making a change was hard work · Changes cost more than expected | Updating my policy was OK · Changes took some effort | Changes made in minutes · Easy to update my policy |
   | Claims | Claim took too long · Claim was a struggle | Claim took a while but got sorted · Claim was OK | Claim sorted fast · Claim handled well |
   | Renewal | Renewal price jumped · Renewal was a hassle | Renewal was OK · Renewal price could be better | Renewal was painless · Fair price at renewal |
   | General | Not what I expected · Wouldn’t recommend | Does the job · Good, with room to improve | Really happy with Kerb · Would recommend |

7. **Not in 6.7b:**
   - Recording whether a title came from a chip. That would need a column and a migration. It's worth having for Phase 9 if canned titles turn out to be common.
   - Ideas for the review text itself.
   - Different wording for car and home policies.

## Figma

Two frames on page `32:15957`: "6.7b Review page · title ideas / Web 1440" (`330:10089`) and "/ Mobile 390" (`330:10261`), with the ideas group at `330:10181` and `330:10343`. The chips are the Tag component (`Selected=True` for the pressed one). Each shows 4 stars and the Price and Claims tags, with the chips "Great price for the cover", "Claim sorted fast" and "Cheaper than I expected". "Claim sorted fast" is pressed and fills the title box. On a phone the three chips wrap onto three lines. The frames get rows in `plan/figma.md`.

## Tests

| Kind | What |
|---|---|
| Unit | `titleIdeas(rating, tags)`: none without a rating; the bands 1–2, 3 and 4–5; first ideas in the tag list's order whatever order the tags were picked in; filling up with second ideas, then general ones; never more than 3; 2 general ideas with no tags; every idea is 3–80 characters with no full stop |
| Component | No chips before stars; chips after stars, and they change with the stars and tags; a tap fills the title, clears a title error, keeps focus on the chip and shows it as pressed; typing hides the chips, clearing brings them back; a chip's title survives a change of stars; the edit page starts with no chips; the chips work from the keyboard |
| E2E | In `e2e/reviews.spec.ts`, tap "Claim sorted fast" after choosing 4 stars, Price and Claims, then type over it. axe already runs on the page at 390, 768 and 1440px |

## Done when

- A customer who has picked their stars sees up to three title ideas that match the stars and tags. Tapping one fills the title, and typing their own hides them.
- Preview checked by Damion, including a phone.

## Branch

`slice/6.7b-review-title-suggestions`, cut from `slice/6.7-reviews-write`. It's rebased onto `staging` once #127 merges, and its PR goes into `staging`.
