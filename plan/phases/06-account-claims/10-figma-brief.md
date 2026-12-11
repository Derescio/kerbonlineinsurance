# 6.10 Figma brief: staff claims console

**For:** the Figma agent. **Written:** 6 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page (`32:15957`), next to the 6.8c frames. **Spec:** [10-staff-claims.md](10-staff-claims.md).

## What this is

The claims handler's side of Kerb. A customer sends a claim (6.5) and follows it on their tracker (6.6). Here a handler picks it up from a shared queue, reads what happened and the photos, talks to the customer, keeps internal notes, approves or declines it, records the payout and marks it paid. An admin can also hand a claim to a named handler.

It's a working tool used all day. It should feel calm and orderly: the next thing to do is obvious, and nothing that reaches the customer or moves money happens without a clear confirm. Customer-visible and internal things must never be confused.

## Rules

- **Start from the 6.8c frames:** copy the console from "6.8c / Audit log · Newest" (`349:12471` web, `349:12509` mobile) and the open menu. Keep the sidebar, wordmark, date line, page title, cards on the sunken background, inline alert, dialogs, toast and no-access card as they are. No new colours. New pieces from existing tokens only.
- **Reuse the customer's claim parts** from 6.6's claim page (Being assessed `304:4987`): the photo grid, the document list, the third-party block and the message bubbles. Don't redraw them in a new style.
- **The nav has four items:** **"Claims"** first, with a badge (7), then "Reviews" (12), "Staff", "Audit log". Claims is selected. Pick an existing file/clipboard icon.
- **Bottom of the sidebar:** "SP · Sam Patel · Claims handler" for a handler's frames; "RA · Rosa Alvarez · Admin" for the admin frames (marked below). A handler's nav shows only "Claims".
- **Internal vs customer:** anything only staff see (internal notes, the "Internal" tag) uses the sunken/neutral surface with a lock icon and the word "Internal". Customer-visible items use the normal card surface. This must be readable in greyscale.
- **Draw only what the data has:** see the sample data. **No** customer address, date of birth, payment card, full bank account number, claim scores, SLA timers, bulk select, export, or delete.
- **Widths:** Web 1440 and Mobile 390 (where marked). On mobile the queue rows become stacked cards, the filters fold behind a "Filters" button showing how many are set, and the claim page stacks: header and actions, then the customer, what happened, files, settlement, timeline, composer.
- **Name the frames** `6.10 / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes. Times as "4 Dec 2026, 14:02"; money as "£1,490.00".

## Sample data

Staff: Rosa Alvarez (H-001, Admin), Priya Shah (H-002, Admin and Claims handler), Sam Patel (H-004, Claims handler), Lee Wong (H-007, Claims handler).

The queue, open claims, oldest sent first:

| Reference | Product · type | Policy line | Customer | Status | Handler | Sent | Flags |
|---|---|---|---|---|---|---|---|
| KRB-C-00038 | Car · Collision | KR24 BXL · Volkswagen Golf | Jane Carter | Received | Unassigned | 1 Dec, 09:12 · 5 days | |
| KRB-C-00040 | Home · Escape of water | 14 Alder Road · Leeds | Tom Okafor | Received | Unassigned | 2 Dec, 17:40 · 4 days | New files |
| KRB-C-00041 | Car · Glass | LM19 KDT · Ford Focus | Aisha Khan | Being assessed | Unassigned | 3 Dec, 08:05 · 3 days | New message |
| KRB-C-00042 | Car · Collision | YB21 RWO · Toyota Yaris | Daniel Hughes | Being assessed | Sam Patel | 3 Dec, 14:02 · 3 days | New message |
| KRB-C-00043 | Home · Storm | 3 Mill Lane · York | Grace Lee | Approved | Sam Patel | 4 Dec, 10:30 · 2 days | |
| KRB-C-00044 | Car · Theft | PX70 HJN · Kia Sportage | Oliver Brown | Received | Unassigned | 5 Dec, 19:55 · yesterday | |

Unassigned shows 4 (00038, 00040, 00041, 00044); Mine (Sam) shows 2 (00042, 00043).

**The claim, KRB-C-00042** (Daniel Hughes):
- Customer: Daniel Hughes, daniel.hughes@example.com, 07700 900123. Policy KRB-P-01187, Car · Comprehensive, 12 Mar 2026 to 11 Mar 2027, excess £350.00 (compulsory £250, voluntary £100).
- What happened: 2 Dec 2026, 18:40, "Junction of Park Street and Queen's Road, Bristol". "I was waiting at the lights when the car behind didn't stop and went into the back of me. The boot won't close properly and the rear bumper is cracked. The other driver gave me their details." Chips: Another vehicle involved, I was rear-ended. Police: not attended.
- Third party: Mark Ellis, AB18 CDE, Admiral, policy ADM-4471920, 07700 900456.
- Files: 4 photos (one "Added 4 Dec"), 1 document "Repair estimate.pdf".
- Timeline, newest first:
  - 5 Dec, 11:20, **Daniel Hughes** (customer message): "Hi, the garage can take the car on Monday. Is that ok?"
  - 4 Dec, 16:02, **Internal**, Sam Patel (H-004): "Third party's insurer contacted, waiting on liability."
  - 4 Dec, 15:45, **Sam Patel** (reply): "Thanks Daniel. I've got your photos and the estimate. I'll be in touch once I've spoken to the other insurer."
  - 4 Dec, 09:31, Customer added 1 photo.
  - 4 Dec, 09:10, Status: Received → Being assessed, Sam Patel (H-004).
  - 4 Dec, 09:10, **Internal**: "Sam Patel (H-004) picked this up."
  - 3 Dec, 14:02, Claim sent by the customer.

**Settlement on KRB-C-00043** (Grace Lee): approved £1,840.00, excess £250.00, payout £1,590.00, payee Grace Lee, account ending 4821, expected 10 Dec 2026, recorded by Sam Patel on 5 Dec.

**A declined claim, KRB-C-00035** (Ryan Moore, Car · Glass, LR68 ZTA · Skoda Octavia, Sam Patel): declined 2 Dec 2026, 10:15, reason "Below the excess", explanation "The windscreen repair is quoted at £120, which is less than your £250 excess, so there's nothing for us to pay. If the quote changes, reply here and we'll look again."

**Decline reasons:** Not covered by the policy · Below the excess · Outside the cover dates · Not enough evidence · Details given were wrong · Duplicate claim.

## Frames

### Queue (`/staff/claims`)

1. **Claims · Unassigned** (Sam): page title "Claims". Owner tabs "Unassigned 4", "Mine 2", "Everyone". Status select showing "Open". Rows as in the table (Unassigned only). Each row: reference (link), product icon with "Car · Collision", the policy line, customer name, status badge (6.6's labels and tones), handler or "Unassigned", "Sent 1 Dec, 09:12" with "5 days" under it, and flag chips ("New message", "New files"). At the bottom, "Show more claims" (secondary). **Web and Mobile.**
2. **Claims · Mine** (Sam): 00042 and 00043.
3. **Claims · Everyone, filtered to a handler** (Rosa, admin): owner tabs plus a "Handler" select set to "Sam Patel (H-004)" (only admins see it), showing Sam's two claims. Also draw the Handler select open: Rosa Alvarez H-001, Priya Shah H-002, Sam Patel H-004, Lee Wong H-007.
4. **Status select open:** Open · Received · Being assessed · Approved · Declined · Paid.
5. **Empty:** "No unassigned claims. New claims appear here when customers send them." and, for a filter that matches nothing, "No claims match these filters." with "Clear filters".

### Claim page (`/staff/claims/KRB-C-00042`)

6. **Claim · Received, unassigned** (00038, Sam): header with "← Claims", "KRB-C-00038", badge Received, "Car · Collision", "Unassigned", "Sent 1 Dec 2026, 09:12". The one primary action: **"Assign to me"**, with the line "Picking it up moves it to Being assessed." Below it, all the claim's sections (customer, what happened, files, timeline), with the composer.
7. **Claim · Being assessed** (00042, Sam's own): header actions **"Approve"** (primary) and **"Decline"** (secondary, not danger red: declining is normal work). The sections in this order on web: a main column (What happened, Third party, Photos and documents, Timeline, Composer) and a side column (Customer and policy card, a "Handled by Sam Patel (H-004)" card). The timeline as in the sample data, internal items marked. The composer is one box with two tabs, **"Reply to customer"** (selected; button "Send reply"; hint "Daniel sees this in their claim and gets a notification.") and **"Internal note"** (button "Add note"; hint "Only staff see this."). **Web and Mobile.**
8. **Composer on Internal note:** frame 7 with the Internal note tab selected, the box on the sunken surface with the lock icon.
9. **Claim · Approved, no settlement** (00043 before recording): header badge Approved, primary action **"Record settlement"**; in the side column an empty settlement card: "No settlement yet. Record the amount and when it'll be paid." with the same button.
10. **Claim · Approved, with settlement** (00043): the settlement card shows Approved £1,840.00, Excess −£250.00, Payout £1,590.00 (bold), "To Grace Lee, account ending 4821", "Expected 10 Dec 2026", "Recorded by Sam Patel, 5 Dec". Card actions "Edit settlement" (link) and **"Mark as paid"** (primary, also in the header).
11. **Claim · Paid** (00043 after): badge Paid, the settlement card "Paid 9 Dec 2026, 15:12 by Sam Patel", no actions except the composer.
12. **Claim · Declined** (00035): badge Declined, the decline in the timeline showing the reason chip "Below the excess" (Internal) and the explanation the customer saw. Header action **"Reopen"** (secondary).
13. **Claim · Admin view** (Rosa on 00042): as frame 7 plus a **"Reassign"** button in the "Handled by" card.

### Dialogs

14. **Approve:** "Approve KRB-C-00042?" "Daniel will see it's approved. Next you'll record the settlement." Buttons "Approve" / "Cancel".
15. **Decline:** "Decline KRB-C-00042". A "Reason" select (the six reasons, "Choose a reason" placeholder; tag it "Staff only"). "Explanation for Daniel" textarea (counter "0 / 1,000"; hint "Daniel sees this in their claim and as a message from you."). Buttons "Decline claim" (danger) / "Cancel". Also draw the error state: "Choose a reason" and "Write at least 10 characters".
16. **Reopen:** "Reopen KRB-C-00035?" "It goes back to Being assessed. Ryan sees the status change." "Why are you reopening it?" textarea (Internal, required). Buttons "Reopen" / "Cancel".
17. **Record settlement** (00043): fields "Approved amount" (£), "Excess" (£, prefilled 250.00, hint "From the policy: £250 compulsory, £0 voluntary"), a read-only "Payout" line that updates as you type ("£1,590.00"), "Payee name" (prefilled "Grace Lee"), "Account ending" (4 digits), "Expected payment date" (date field, hint "Up to 30 days from today"). Buttons "Save settlement" / "Cancel". Also a state where the excess exceeds the amount: "Payout £0.00" with the hint "The excess is more than the approved amount, so nothing is paid." **Web and Mobile.**
18. **Mark as paid:** "Mark £1,590.00 to Grace Lee as paid?" "Only do this once the money has been sent. It settles the claim and tells Grace." Buttons "Mark as paid" / "Cancel".
19. **Reassign** (admin): "Reassign KRB-C-00042" with a list of radio rows (Rosa Alvarez H-001, Priya Shah H-002 "3 open", Sam Patel H-004 "Current · 2 open", Lee Wong H-007 "5 open"), plus an "Unassigned (back to the queue)" option. Buttons "Reassign" / "Cancel". *(Open counts are shown only here; drop them if they crowd the row.)*
20. **Confirm it's you** over Record settlement: reuse 6.8b's frame (`344:15820`).

### States

21. **Claim changed:** frame 7 with the inline alert at the top: "This claim changed while you were looking. Reload to see it." with "Reload".
22. **Toasts:** "Assigned to you. KRB-C-00038 is now being assessed." · "Reply sent." · "Settlement saved." · "KRB-C-00043 marked as paid."
23. **No access:** a staff member with no claims access opening `/staff/claims`: the console with their nav and a card "You don’t have access to claims."
24. **Menu open** (Mobile 390): the console menu with Claims (7), Reviews (12), Staff, Audit log, as Rosa.

## Hand back

The list of node IDs per frame and state, and anything you couldn't draw from this data.
