# 6.7b Review title ideas: plan

**Spec:** [07b-review-title-suggestions.md](07b-review-title-suggestions.md). Small slice: built inline, one final review.

## Global constraints

- The wording table in the spec's decision 6 is the copy, exactly.
- No server, schema or migration change.
- Chips are the existing `Tag` component (toggle buttons, `aria-pressed`).
- Existing tests that find the "Price" tag by name must use an exact name once "Great price for the cover" can show (vitest and Playwright match names as case-insensitive substrings).

## Tasks

1. **`titleIdeas(rating: number | null, tags: ReviewTag[]): string[]`** in `src/features/reviews/title-ideas.ts`, with `TITLE_IDEAS` and `GENERAL_IDEAS`. Unit tests first in `title-ideas.test.ts` (the spec's Unit row).
2. **`TitleIdeas`** (`TitleIdeas.tsx`, a group labelled "Ideas" under the title field) and the page's state in `ReviewPage.tsx`: `titleOwn` (true when the customer typed a non-empty title; starts true on the edit page when a title is saved; false after a tap or when cleared). Chips show when `rating !== null && !titleOwn`. Component tests first in `review-page.browser.test.tsx` (the spec's Component row). CSS in `reviews.css`.
3. **E2E**: tap "Claim sorted fast" in `e2e/reviews.spec.ts`, then type over it; exact names for the Price tag. Mark 6.7b done in the spec, `phase.md` and `build-plan.md`.

## Review focus

- A tap after a typed title (impossible: chips are hidden), and a tap after a validation error (the error clears).
- A whitespace-only title counts as empty: the chips come back.
- Changing stars with a chip's title in the box: the title stays, the chips change, and none is pressed.
- The send handler still trims and validates a chip title like any other.
- Keyboard: Tab reaches each chip, and Space or Enter fills the title.
