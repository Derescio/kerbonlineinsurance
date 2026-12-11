# 6.11 Figma brief: staff referral queue

**For:** the Figma agent. **Written:** 7 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page (`32:15957`), next to the 6.10 frames. **Spec:** [11-staff-referrals.md](11-staff-referrals.md).

## What this is

The underwriting side of Kerb. When a customer's quote trips a rule the price can't settle alone (a very high-value car, a large rebuild cost, a big turnover), the quote is saved as **referred** and the customer is told "We need to check a couple of things before we can offer cover". Here a claims handler or admin opens the referral, reads the risk and the rule that sent it, and either **approves** it, optionally adding a loading of 0–100% to the premium, or **declines** it with a reason. The customer then finds the result on their saved quotes: ready to buy at the new price, or marked declined with a plain reason.

It's a short decision, made carefully. The handler must see exactly what they're deciding and, before approving, the price the customer will pay. Staff see the rule's figures; customers never do.

## Rules

- **Start from the 6.10 frames:** copy the console and queue from "6.10 / Claims · Unassigned" (web and mobile) and the claim page's layout from "6.10 / Claim · Being assessed". Keep the sidebar, cards, filters, badges, dialogs, toasts, inline alert and no-access card as they are. No new colours; new pieces from existing tokens only.
- **The nav has five items:** Claims (7), **Referrals (5)**, Reviews (12), Staff, Audit log. Referrals is selected. Pick an existing scales/clipboard-check icon. A handler's nav shows Claims and Referrals only.
- **Bottom of the sidebar:** "SP · Sam Patel · Claims handler" (handler frames); "RA · Rosa Alvarez · Admin" where marked.
- **Staff vs customer wording:** the "Why it was referred" card shows the figure and the line ("Insurance group 46 · referral line 40"). The customer's cards **never** show a threshold or figure.
- **Draw only what the data has:** no assignee, no bulk select, no export, no delete, no customer date of birth on the referral page (driver ages are fine), no payment details.
- **Widths:** Web 1440 and Mobile 390 (where marked). On mobile, queue rows become stacked cards and filters fold behind "Filters (n)"; the referral page stacks header and actions, why, the risk, the price, the customer, history.
- **Name the frames** `6.11 / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes. Times "4 Dec 2026, 14:02"; money "£1,490.00"; loading "+20%".

## Sample data

Staff: Rosa Alvarez (H-001, Admin), Sam Patel (H-004, Claims handler).

The queue, waiting, oldest first:

| Quote · item | Risk | Customer | Rule (staff words) | Cover · price | Referred | Tags |
|---|---|---|---|---|---|---|
| KRB-Q-10412 · Car | Porsche 911 Carrera · KR23 PZX | Marcus Hale | Insurance group 50 · referral line 40 | Comprehensive · £2,184.00 | 1 Dec, 09:12 · 6 days | |
| KRB-Q-10433 · Home | 5-bed detached · GU4 | Helen Ashworth | Rebuild cost £1.4m · referral line £1m | Comprehensive · £1,312.40 | 2 Dec, 17:40 · 5 days | Bundle |
| KRB-Q-10433 · Car | Range Rover Sport · GU71 RRS | Helen Ashworth | Car value £96,000 · referral line £75,000 | Comprehensive · £1,940.10 | 2 Dec, 17:40 · 5 days | Bundle |
| KRB-Q-10450 · Car | Ford Fiesta · LM20 FTA | Josh Reed (19) | New licence and group 21 · referral line group 20 | Third party, fire and theft · £3,050.00 | 4 Dec, 08:05 · 3 days | |
| KRB-Q-10461 · Business | Florist · £6.2m turnover | Bloom & Stem Ltd | Turnover £6.2m · referral line £5m | Standard · £4,820.00 | 5 Dec, 19:55 · 2 days | |

One older row for the "Over 30 days" flag: KRB-Q-10102 · Car · Audi RS6 · Nina Carr · 3 Nov · 34 days.

Decided (newest first): KRB-Q-10398 · Car · Approved +15% by Sam Patel, 5 Dec; KRB-Q-10377 · Home · Declined (Past claims) by Rosa Alvarez, 4 Dec.

**The referral, KRB-Q-10412 · Car** (Marcus Hale, marcus.hale@example.com):
- Why: "Insurance group 50, above the referral line of 40" (rule `high_insurance_group`).
- Car: Porsche 911 Carrera 3.0, 2023, petrol, value £118,000, group 50, kept on a driveway, social and commuting, 8,000 miles.
- Main driver: Marcus Hale, 46, full UK licence 24 years, no claims, no convictions. Named driver: Claire Hale, 44, spouse, 22 years, no claims.
- Postcode district SL5; start date 15 Dec 2026.
- Price: Comprehensive premium £1,960.00, add-ons Breakdown £84.00, IPT £235.20, fee £25.00 → £2,304.20 a year (rating version car v2).
- History: "1 Dec 2026, 09:12 · Referred by the rater · Insurance group above the referral line".

**Approve at +20%:** premium £2,352.00, total £2,751.84 a year.

**Customer reasons** (decline): Past claims → "The number of past claims is more than we can cover online"; High vehicle value → "The car's value is above what we can cover online".

**Decline codes in the select:** the item's own rule first, then Past claims · High vehicle value · High insurance group · Driver age · New licence with a high group · High rebuild cost · High contents value · Old property · Premium above maximum.

## Frames

### Queue (`/staff/referrals`)

1. **Referrals · Waiting** (Sam): page title "Referrals". Status tabs "Waiting 5", "Approved", "Declined". Product select "All products". Rows as in the table: quote reference and item (link), product icon and the risk, customer, the rule in staff words, cover level and price, "Referred 1 Dec, 09:12" with "6 days" under it, and a "Bundle" tag where marked. At the bottom, "Show more referrals". **Web and Mobile.**
2. **Over 30 days:** one row (KRB-Q-10102) with a warning chip "Over 30 days".
3. **Decided:** the Approved tab (row shows "Approved +15% · Sam Patel · 5 Dec") and the Declined tab (row shows "Declined · Past claims · Rosa Alvarez · 4 Dec").
4. **Product select open:** All products · Car · Home · Business.
5. **Empty:** "No referrals waiting. Quotes the rules refer appear here." and "No referrals match these filters." with "Clear filters".

### Referral page (`/staff/referrals/KRB-Q-10412/car`)

6. **Referral · Waiting** (Sam, KRB-Q-10412 · Car): header "← Referrals", "KRB-Q-10412 · Car", badge "Waiting 6 days", actions **"Approve"** (primary) and **"Decline"** (secondary, not danger: declining is normal work). Main column: "Why it was referred" card, "The car" card, "Drivers" card, "The price" card (premium, add-ons, IPT, fee, total, "Rating version car v2"). Side column: "Customer" card (name, email), "History" card. **Web and Mobile.**
7. **Bundle item** (KRB-Q-10433 · Home): as frame 6 for the home (property card instead of car and drivers), plus a "Bundle" card in the side column: "Also on this quote: Car · Range Rover Sport · Waiting" with a link, and the line "The customer hears once both items are decided. If one is declined, the bundle discount goes."
8. **Business item** (KRB-Q-10461): a "The business" card (trade Florist, turnover £6.2m, 14 employees, cover sections: Contents and stock, Business interruption).
9. **Approved** (KRB-Q-10398): badge "Approved +15%", no actions, the price card showing the loaded price with an "Underwriter loading +15%" line, history ending "5 Dec 2026, 11:20 · Approved by Sam Patel (H-004) · +15% · 'Checked the garage and tracker.'".
10. **Declined** (KRB-Q-10377): badge "Declined", history with the code "Past claims" and the note, marked Internal.

### Dialogs

11. **Approve** (KRB-Q-10412): title "Approve KRB-Q-10412 · Car". "Loading" number field with "%" suffix (hint "0 to 100. Added to the premium only."), live line "New price £2,751.84 a year (was £2,304.20)". "Note" textarea, tagged "Staff only", counter "0 / 500". Buttons **"Approve at £2,751.84"** / "Cancel". Also the error "Enter a whole number from 0 to 100". **Web and Mobile.**
12. **Decline:** "Decline KRB-Q-10412 · Car". "Reason" select (the codes above, the item's own preselected); under it, "The customer sees: “The car’s value is above what we can cover online.”" in a quiet box. "Note" textarea (Staff only, 500). Buttons "Decline quote" (danger) / "Cancel".
13. **Confirm it's you** over Approve: reuse 6.8b's frame (`344:15820`).

### States

14. **Already decided:** frame 6 with the inline alert "This referral has already been decided. Reload to see it." and "Reload".
15. **Toasts:** "KRB-Q-10412 approved at £2,751.84." · "KRB-Q-10377 declined."
16. **No access:** the console with a card "You don’t have access to referrals."
17. **Menu open** (Mobile 390): Claims (7), Referrals (5), Reviews (12), Staff, Audit log, as Rosa.

### The customer's saved quotes (`/quote/retrieve`)

Start from the existing saved-quote cards (5.7b / 6.1b frames).

18. **Approved:** the normal ready card (Porsche 911 · KR23 PZX, £2,751.84 a year, "Valid until 6 Jan 2027", "Continue quote") with a quiet history line "Referred 1 Dec · Reviewed 7 Dec · Approved". **Web and Mobile.**
19. **Declined:** a card with a "Declined" badge, the risk line, "The car’s value is above what we can cover online.", the history line "Referred 3 Dec · Reviewed 5 Dec · Declined", and no button. **Web and Mobile.**
20. **Bundle, one approved and one declined:** the ready card for the car with its price, and under it "Home · 5-bed detached · GU4 — Declined: the rebuild cost is above what we can cover online."

## Hand back

The list of node IDs per frame and state, and anything you couldn't draw from this data.
