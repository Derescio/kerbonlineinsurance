# 6.9 Figma brief: public reviews

**For:** the Figma agent. **Written:** 5 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page (`32:15957`), next to the 6.7 review frames.

## What this is

The public side of Kerb's customer reviews: a `/reviews` page anyone can open, and a reviews section on the landing page. A visitor should leave trusting Kerb, knowing what to expect (strengths and weak spots), and knowing what to do next. So the page is honest before it's flattering: the spread of ratings is as visible as the average, low ratings sit in the list like any other, and every review is marked as from a verified Kerb demo customer.

## Rules

- **Start from the public site:** the landing page's header, footer, container and type (Landing page – Web, `53:1920`; trust strip `54:1994` web, `103:5588` tablet, `103:5648` mobile). Use the 5-star component (`104:2502`) as 6.7 does. No new colours.
- **Draw only what the data has:** "Jane C.", "Verified Kerb demo customer", product (Car insurance or Home insurance), published date, stars, title, text, tags (Price, Buying online, Customer service, Making changes, Claims, Renewal) and photos. **No** avatars, full surnames, locations, "helpful" votes, replies from Kerb, review search, or sort menu.
- **Never look like a real rating badge:** no Trustpilot-style logos or "Excellent" wording; the score always says it's from Kerb demo customers.
- **Three widths:** Web 1440, Tablet 768 (main state only), Mobile 390.
- **Name the frames** `6.9 / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes.

## Sample data

Summary for all reviews: 4.2 from 128 reviews; 5★ 71, 4★ 30, 3★ 12, 2★ 8, 1★ 7. Mentioned most: Claims 34, Price 29, Customer service 22, Buying online 18, Making changes 9, Renewal 6. For "Car" only: 4.3 from 81.

| Name | Product | Date | Stars | Title | Text | Tags | Photos |
|---|---|---|---|---|---|---|---|
| Jane C. | Car insurance | 3 Dec 2026 | 5 | Claim sorted in a week | My car was hit while parked. I sent photos from my phone and had a decision in five days, with a courtesy car the next morning. | Claims, Customer service | 2 |
| Tom R. | Home insurance | 2 Dec 2026 | 2 | Price went up at renewal | Cover has been fine, but my renewal came in £60 higher with no claims. I had to ring to find out why. | Price, Renewal | 0 |
| Priya S. | Car insurance | 28 Nov 2026 | 4 | Easy to buy, one hiccup | Quote to policy in ten minutes. Adding my partner as a driver needed a second try. | Buying online, Making changes | 0 |
| Leo M. | Home insurance | 25 Nov 2026 | 1 | Slow to hear back | Waited a week for an update on a leak claim. It was paid in the end. | Claims | 1 |

## Frames

1. **Reviews · All:** page title "Customer reviews".
   - **Summary card:** "4.2" large with stars, "from 128 reviews", and the line "Every review here is from a verified Kerb demo customer. We publish low ratings too."
   - **Spread:** five bars, 5★ to 1★, each with its count, each a link.
   - **Mentioned most:** the six tags with counts, as links.
   - **Next step:** "Get a quote" (primary) and "Retrieve a saved quote" (secondary), next to the summary.
   - **Filters** above the list: Product (All · Car · Home, as tabs or a segmented control), Stars (Any ▾), Tag (Any ▾).
   - **The list** (the four reviews above, newest first): each a card with name, "Verified Kerb demo customer", product · date, stars, title, text, tag labels and photo thumbnails.
   - "Show more reviews" (secondary) below, then the next-step buttons again.
2. **Reviews · Car:** the Car filter on; the summary reads "4.3 from 81 reviews"; the next step reads "Get a car quote".
3. **Reviews · 2 stars:** the stars filter at 2★ (from the spread link), showing Tom's review; the Stars select shows "2 stars". The summary still covers all ratings.
4. **Reviews · No matches:** "No reviews match these filters." with "Show all reviews".
5. **Reviews · No reviews yet:** no summary numbers; "No reviews yet. Once customers share how Kerb went, they’ll show here." and "Get a quote".
6. **Reviews · Photo open:** Jane's photo opened large over the page (a dialog with a close button and her name, "Photo 1 of 2").
7. **Landing · Trust strip with rating:** the first stat becomes "4.2 ★ from 128 reviews" with "From verified Kerb demo customers", as a link; the other two stats as today.
8. **Landing · What customers say:** a new section after the trust strip: the heading "What customers say", three review cards (name, product, stars, title, about two lines of text with "Read more"), and "See all reviews". No photos.

Mobile 390: frames 1, 3, 6, 7 and 8 (the spread and tag counts stack above the list; filters may fold behind a "Filters" button as 6.8c's do). Tablet 768: frame 1.
