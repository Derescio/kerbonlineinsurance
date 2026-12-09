# 6.11b Figma brief: referred policy changes

**For:** the Figma agent. **Written:** 8 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page (`32:15957`), next to the 6.11 frames. **Spec:** [11b-referred-changes.md](11b-referred-changes.md).

## What this is

6.11 put a person behind referred quotes. This does the same for **changes to a policy someone already holds**. When a customer's change trips a rule (say they replace their car with a very high-group one), they're now offered **Send for review** instead of a dead end. The change waits in the staff referral queue. A handler approves it with an optional loading on the premium, or declines it. The customer then sees the result on their policy page and, if approved, confirms and pays the difference.

The handler's question is different from a quote's: they're deciding a **change to a live policy**, so they need to see the policy as it is, the change asked for, and what the customer would pay today.

## Rules

- **Start from the 6.11 frames** (queue `370:23620` / `370:23877`, referral page `370:25256` / `370:25512`, approve dialog `370:26650`, decline `370:27300`, already decided `370:27892`) and the 6.3b policy page and change dialogs (Account · Policy `183:3502`, dialogs `183:3784`, Change car `183:3955`'s family). No new colours; new pieces from existing tokens.
- **Staff see figures, customers never do.** Customer copy uses the plain reason lines only.
- **Draw only what the data has:** no assignee, no editing the change on the staff side, no payment details.
- **Widths:** Web 1440 and Mobile 390 where marked.
- **Name the frames** `6.11b / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes. Times "8 Dec 2026, 14:02"; money "£969.64"; loading "+20%".

## Sample data

Staff: Sam Patel (H-004, Claims handler), Rosa Alvarez (H-001, Admin).

**The change:** Daniel Okafor (daniel.okafor@example.com), car policy **KRB-204518**, annual, 18 Jun 2026 – 17 Jun 2027 (200 days left on 8 Dec).
- Today: Ford Focus Titanium 1.0 · AB19 FCS, group 18, value £11,500. Comprehensive. Main driver Daniel Okafor, 38, licence 19 years. No named drivers.
- Asked: **Replace car with Mercedes-AMG A 45 S · MA22 AMG**, 2022, petrol, group 47, value £54,000, kept on a driveway.
- Why (staff): "Insurance group 47, at or above the referral line of 45". Customer line: "The car’s insurance group is higher than we can cover online".
- Price for a year (rating version car v1): now £741.80 (premium £640.00, IPT £76.80, fee £25.00). With the new car £2,097.00. With the new car **+20%**: £2,511.40 (premium £2,220.00).
- What the customer pays today: without loading **£742.58**; at +20% **£969.64** ("for the rest of the year, 200 days").
- Sent 8 Dec 2026, 14:02.

**Monthly variant** (for the approve preview line): "Each of the remaining 6 payments goes up by £92.18".

**Queue, waiting, oldest first** (mixed with 6.11's quote rows):

| Reference | What | Customer | Rule | Price | Sent | Tag |
|---|---|---|---|---|---|---|
| KRB-Q-10412 · Car | Porsche 911 Carrera · KR23 PZX | Marcus Hale | Insurance group 50 · line 45 | £2,304.20 | 1 Dec, 09:12 · 7 days | |
| KRB-204518 · Car | Replace car with Mercedes-AMG A 45 S | Daniel Okafor | Insurance group 47 · line 45 | £741.80 → £2,097.00 | 8 Dec, 14:02 · today | Policy change |
| KRB-198330 · Home | Contents to £180,000 | Aisha Rahman | Contents £180,000 · line £150,000 | £412.60 → £538.90 | 8 Dec, 15:30 · today | Policy change |

## Frames

### Queue (`/staff/referrals`)

1. **Referrals · Waiting with changes** (Sam): 6.11's queue with a second select **"All types"** (All types · New quotes · Policy changes) beside "All products". Rows as in the table: a change row shows the policy reference, the change in one line, a "Policy change" tag, and the price as "now → with change". **Web and Mobile.**
2. **Type select open** and **Policy changes only** (the two change rows).

### Change page (`/staff/referrals/change/…`)

3. **Change · Waiting** (KRB-204518): header "← Referrals", "KRB-204518 · Policy change", badge "Waiting since today", actions **Approve** / **Decline**. Main column:
   - "Why it was referred" (staff line).
   - **"The change"**: two columns, *Now* and *Asked for*: Ford Focus Titanium 1.0 · AB19 FCS · group 18 · £11,500 → Mercedes-AMG A 45 S · MA22 AMG · group 47 · £54,000.
   - **"The policy"**: KRB-204518, Comprehensive, annual, 18 Jun 2026 – 17 Jun 2027, 200 days left, main driver Daniel Okafor (38, 19 years), "No loading".
   - **"The price"**: A year now £741.80 · With the change £2,097.00 · "Customer pays today £742.58 for the rest of the year" · "Rating version car v1".
   Side column: Customer, History ("8 Dec 2026, 14:02 · Sent for review by the customer · Insurance group above the referral line"). **Web and Mobile.**
4. **Change · Policy already loaded:** the policy card shows "Loading +15% · approved 2 Oct for the named driver Joy Okafor, 81" and a note under the actions: "A new loading replaces the current one."
5. **Change · Approved +20%:** badge "Approved +20% · waiting for the customer", price card with the loaded line, history ending "8 Dec 2026, 16:40 · Approved by Sam Patel (H-004) · +20% · 'Checked the garage and tracker.'", and "Confirm by 7 Jan 2027".
6. **Change · Declined:** badge "Declined", history with the code and note marked Internal.
7. **Change · Car can’t be priced:** reason "No rating band for this car in this rating version", **Approve** disabled with the line "This car can’t be priced on the policy’s rates", Decline enabled.
8. **No longer waiting:** inline alert "This change is no longer waiting. The customer changed their policy." with "Back to referrals".

### Dialogs

9. **Approve change** (KRB-204518): 6.11's approve dialog, title "Approve KRB-204518 · Policy change". Loading field, live lines "With the change £2,511.40 a year (now £741.80)" and "Customer pays £969.64 today for the rest of the year". Button **"Approve at +20%"**. **Web and Mobile.**
10. **Approve change, monthly:** the second line reads "Each of the remaining 6 payments goes up by £92.18".

### The customer (policy page `/account/policies/KRB-204518`)

11. **Change dialog · Needs review:** the Change car dialog after entering MA22 AMG: an info Alert "We need to check this change before we can make it." with the line "The car’s insurance group is higher than we can cover online." Buttons **Send for review** (primary) / Back. **Web and Mobile.**
12. **Policy page · Waiting card:** above "Make a change", a card "Change waiting for review": "Replace car with Mercedes-AMG A 45 S · sent 8 Dec", "We’ll email you when it’s been reviewed.", link **Withdraw**. **Web and Mobile.**
13. **Approved card:** "Your change is approved", "Replace car with Mercedes-AMG A 45 S", "Confirm by 7 Jan 2027", primary **Confirm change**. **Web and Mobile.**
14. **Confirm dialog (approved):** the Change car dialog, read-only on the Mercedes, with 6.3b's price Alert "You’ll pay £969.64 now for the rest of the year", the note "The change applies from today. There’s no admin fee.", Back / **Confirm change**.
15. **Declined card:** "We can’t make this change", "Replace car with Mercedes-AMG A 45 S", the line "The car’s insurance group is higher than we can cover online.", link Dismiss.
16. **Stale notice:** an info Alert "Your change for review was withdrawn because your policy changed. Please send it again." with Dismiss.

## Hand back

The list of node IDs per frame and state, and anything you couldn't draw from this data.
