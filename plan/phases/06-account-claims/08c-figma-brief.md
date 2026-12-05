# 6.8c Figma brief: audit log

**For:** the Figma agent. **Written:** 4 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page (`32:15957`), next to the 6.8 and 6.8b frames.

## What this is

The third screen of Kerb's staff console, after Reviews (6.8) and Staff (6.8b). An admin reads the audit log, which records who did what to which record and when, and checks the log hasn't been tampered with. They use it to see what one person did, to trace one claim or policy, and to answer a complaint or a regulator.

It's a dense, read-only list for careful reading. It should feel calm and exact, like a ledger: times and ids line up, and nothing on it changes data except the "Verify chain" check.

## Rules

- **Start from the 6.8b frames:** copy the console from "6.8b / Staff · Active" (`344:14651` web, `344:14849` mobile) and the open menu (`344:17255`). Keep the sidebar, wordmark, date line, page title, cards on the sunken background, inline alert, and no-access card (`344:15931`) as they are. No new colours. New pieces built from existing tokens only: a filter bar (selects, a text field, two date fields, chips), a list row that expands, and a result panel.
- **The nav has three items:** "Reviews" with its badge (12), "Staff", then **"Audit log"** (no badge), with Audit log selected. Pick an existing list/history/shield icon.
- **Bottom of the sidebar:** "RA · Rosa Alvarez · Admin" and "Log out", as before.
- **Draw only what the data has:** time, row number, actor (staff name and code, or "Customer", "System", "Closed account", "Deleted account"), the role at the time, the action's description and its name, the record type and id; expanded: changed fields, reason, request id. **No** customer names or emails in rows, IP addresses, hashes, total counts, page numbers, export button, edit or delete.
- **Two widths:** Web 1440 and Mobile 390. On mobile the rows become stacked cards and the filters fold behind a "Filters" button that shows how many are set.
- **Name the frames** `6.8c / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes. Times as "4 Dec 2026, 14:02:31".

## Sample data

Newest first:

| # | Time | Actor | Role | Action (description · name) | Record |
|---|---|---|---|---|---|
| 1172 | 4 Dec 2026, 14:02:31 | Rosa Alvarez (H-001) | Admin | An admin deactivated a staff member, ending their sessions · `staff.deactivated` | User u_8f3k2… |
| 1171 | 4 Dec 2026, 13:58:10 | Sam Patel (H-004) | Claims handler | A staff member opened a claim · `claim.viewed` | Claim c_19a7d… |
| 1170 | 4 Dec 2026, 13:41:05 | Customer | Customer | A customer submitted a claim · `claim.submitted` | Claim c_19a7d… |
| 1169 | 4 Dec 2026, 11:20:44 | Customer | Customer | A customer changed where their car is kept · `policy.address_changed` | Policy p_77be0… |
| 1168 | 4 Dec 2026, 03:00:02 | System | | Next year's price was worked out and sent to the customer · `policy.renewal_offered` | Policy p_2c91a… |
| 1167 | 3 Dec 2026, 16:12:09 | Priya Shah (H-002) | Admin, Claims handler | A staff member rejected a review, or took a published one down · `review.rejected` | Review r_0d4e1… |
| 1166 | 3 Dec 2026, 09:14:55 | Closed account | Customer | A customer asked to close their account · `account.closure_requested` | User u_51ac9… |

Row 1172 expanded: "revokedSessions 2", "returnedClaims 3", "Request req_7Hc2…". Row 1167 expanded: "status pending → rejected", "Reason Offensive or abusive".

## Frames

1. **Audit log · All:** page title "Audit log". At the top right, the verify area: "Last checked 3 Dec 2026, 09:14 by Priya Shah: intact" in small muted text, and a secondary button "Verify chain". Below, the filter bar:
   - "Person": a select showing "Anyone";
   - "Action": a select showing "All actions";
   - "Record": a select "Any type" plus an id field "Record id";
   - "From" and "To" date fields.

   Then the rows above, each on one line at web width. The actor and the record are links. A chevron on each row opens it. At the bottom: "Older" (secondary), and no "Newer" on the first page.
2. **Row expanded:** frame 1 with row 1172 open, showing the changed fields as label/value pairs, and the request id in monospace.
3. **Filtered by a staff member:** a chip "Rosa Alvarez (H-001) ×" under the filter bar; only Rosa's rows, including one about her account ("Someone was made staff · `staff.added`", actor System).
4. **Person picker open:** the Person select open, with a "Staff" group (Rosa Alvarez H-001, Priya Shah H-002, Sam Patel H-004, Lee Wong H-007 marked "Deactivated") and below it a "Customer by email" field with the hint "Exact email address" and a "Find" button. Also draw its error: "No account uses that email."
5. **Filtered by a customer:** a chip "Customer account u_51ac9… ×" and that customer's rows.
6. **Action and record filters:** the Action select open, grouped by area (Account, Claim, Policy, Review, Staff, …), each group starting with "All claim actions"-style entries; and a second state with chips "Claims · c_19a7d… ×" and "From 1 Dec 2026 ×".
7. **Older page:** "Newer", "Older" and "Back to newest".
8. **Empty:** "Nothing matches these filters." with "Clear filters".
9. **Verify chain:**
   - **Checking:** the button reads "Checking…", disabled.
   - **Intact:** a success panel under the title, "Chain intact. 1,172 rows checked, 2 daily anchors match. Checked 4 Dec 2026, 14:05."
   - **Broken:** a danger panel, "Chain broken at row #842: this row was changed after it was written." with a link "Show row #842".
10. **No access** (a claims handler): the console with only Reviews in the nav and a card "You don’t have access to the audit log."
11. **Staff page with View activity:** "6.8b / Staff · Active" with a small "View activity" link added to each row, next to the existing buttons.

Mobile 390: frames 1 and 2 (row cards, one expanded), the filters sheet open with two set, frame 9 intact, and the menu open showing all three nav items.
