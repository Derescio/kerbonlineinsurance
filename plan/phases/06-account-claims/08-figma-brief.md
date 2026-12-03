# 6.8 Figma brief: the admin console and review moderation

**For:** the Figma agent. **Written:** 2 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page (`32:15957`), next to the 6.7 frames.

## What this is

Customers write reviews of their policies, and each one waits until an admin checks it. The admin works through a queue:
- **Approve** publishes the review on Kerb's site.
- **Reject** keeps it off, with one reason from a fixed list. The customer sees that reason.
- **Take down** removes a published review, also with a reason.

This is the first screen of Kerb's staff console. Later screens (users, audit, claims, referrals and imports) go in the same layout, so the layout matters as much as the queue.

It should feel calm and quick: an admin reads, decides and moves on.

## Rules

- **Use the existing console** from "Ops · Admin" (`184:3886`, start from `01 · Overview` `184:3893`): the dark green sidebar with the "kerb ops" wordmark, nav items with icons and a count badge, and the person at the bottom; then the date line, page title and cards on the sunken background. Use tokens, type, cards, badges, buttons, tabs, radios and dialogs as they are, with no new colours. Use the Stars component (`104:2502`) and the Tag component.
- **The sidebar nav has one item only, "Reviews"**, with the waiting count (e.g. 12) as its badge. Don't draw Overview, Customers, Policies or Payments: they aren't built.
- **Bottom of the sidebar:** "RA · Rosa Alvarez · Admin", and a "Log out" link.
- **Draw only what the data has:** stars, tags, title, text, up to 3 photos, the policy line, the dates, the status and the reason. **No** customer email, address or phone, no reply box, no edit-text field, no bulk select and no notes.
- **Two widths:** Web 1440 and Mobile 390. On mobile the sidebar becomes a top bar with the wordmark and a "Menu" button. Draw the menu open as a sheet in one extra frame.
- **Name the frames** `6.8 / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes.

## Sample data

- **Review 1** (waiting): 4 stars "Very good", tags Price and Claims, title "Claim sorted fast", text "Sent photos from my phone the same evening and had the payout within two weeks. Would have liked a call to explain the excess, but no complaints.", 2 photos. "Jane C. · Car insurance · KRB-482913", "Sent 2 Dec 2026, 14:05".
- **Review 2** (waiting): 2 stars "Fair", tag Renewal, title "Renewal price jumped", text "My renewal went up by a third with no claims. Got it down after a chat, but I shouldn’t have had to ask.", no photos. "Tom O. · Home insurance · KRB-511204", "Sent 1 Dec 2026, 09:40 · Edited 2 Dec 2026, 08:12".
- **Published:** review 1 with "Published 2 Dec 2026".
- **Rejected:** a 1-star review with the reason "Contains personal details", "Rejected 2 Dec 2026".

## Frames

1. **Reviews · Waiting:** page title "Reviews". Tabs "Waiting 12", "Published 48" and "Rejected 3". Two review cards, each with "Approve" (primary) and "Reject" (secondary). "Show more" under the list.
2. **Reviews · Published:** the same with the Published tab. Each card has a "Published …" line and "Take down" (secondary).
3. **Reviews · Rejected:** each card shows the reason in a muted line or badge and has "Approve".
4. **Reject dialog:** title "Reject this review?", text "The customer sees the reason and can edit their review and send it again." Five radios:
   - Contains personal details
   - Offensive language
   - Not about Kerb insurance
   - Advertising or spam
   - A photo isn’t suitable

   Then "Cancel" and "Reject review" (danger). Also draw the state with no reason chosen after pressing Reject review: an error "Choose a reason."
5. **Take down dialog:** the same, with title "Take down this review?", text "It comes off our site. The customer sees the reason." and button "Take down review".
6. **Photo dialog:** one photo large, "Photo 1 of 2", previous and next, and "Close".
7. **Toast** after Approve: "Review published", over frame 1 with that card gone.
8. **Review changed:** a card with an inline danger alert "This review changed while you were looking. Reload to see it." and a "Reload" button.
9. **Empty states:**
   - Waiting: "No reviews waiting. New ones appear here as customers send them."
   - Published: "No published reviews yet."
   - Rejected: "No rejected reviews."
10. **No access** (a claims handler): the console with an empty nav and a card "You don’t have access to reviews."

Mobile 390: frames 1, 4, 6 and 8 and the open menu. The rest follow the same rules.
