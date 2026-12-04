# 6.8b Figma brief: staff users

**For:** the Figma agent. **Written:** 3 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page (`32:15957`), next to the 6.8 frames.

## What this is

The second screen of Kerb's staff console, after Reviews (6.8). An admin manages who is staff:
- **Add staff:** turn an existing customer account into a claims handler, an admin or both, by email.
- **Change roles** of someone who's active.
- **Deactivate** someone who leaves: they're signed out at once and their open claims go back to the queue.
- **Reactivate** someone deactivated by mistake, or who comes back.

Nothing is deleted. It should feel careful but quick: these are rare, serious actions, so the dialogs say plainly what will happen.

## Rules

- **Start from the 6.8 frames:** copy the console from "6.8 / Reviews · Waiting" (`338:11040` web, `338:11278` mobile) and the open menu (`338:14345`). Keep the sidebar, wordmark, date line, page title, tabs, cards on the sunken background, dialogs, toast (`338:13817`), inline alert (`338:11807`) and no-access card (`338:14243`) as they are. No new colours or components beyond a checkbox and a table row or card built from existing tokens.
- **The nav has two items:** "Reviews" with its badge (12), then **"Staff"** (no badge), with Staff selected. Pick an existing people/users icon.
- **Bottom of the sidebar:** "RA · Rosa Alvarez · Admin" and "Log out", as in 6.8.
- **Draw only what the data has:** name, staff code, email, roles, started and deactivated dates. **No** phone, address, photo, last-seen time, search box, bulk select, delete button, or per-person page.
- **Actions sit on each row** as small secondary buttons, not a "⋯" menu: Active rows have "Change roles" and "Deactivate"; Deactivated rows have "Reactivate".
- **Two widths:** Web 1440 and Mobile 390. On mobile the rows become stacked cards with the buttons at the bottom of each card.
- **Name the frames** `6.8b / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes.

## Sample data

| Name | Code | Email | Roles | Dates |
|---|---|---|---|---|
| Rosa Alvarez (the signed-in admin, shows "You") | H-001 | rosa.alvarez@kerb.example | Admin | Started 12 Oct 2026 |
| Priya Shah | H-002 | priya.shah@kerb.example | Admin, Claims handler | Started 14 Oct 2026 |
| Sam Patel | H-004 | sam.patel@kerb.example | Claims handler | Started 3 Dec 2026 |
| Lee Wong (deactivated) | H-007 | lee.wong@kerb.example | Claims handler | Started 2 Nov 2026 · Deactivated 1 Dec 2026 |

Tabs: "Active 3", "Deactivated 1". Roles show as badges: "Admin" and "Claims handler". Rows are sorted by name.

## Frames

1. **Staff · Active:** page title "Staff", an "Add staff" primary button at the top right, tabs, and the three active rows. Rosa's row shows a "You" badge and has "Change roles" only (no "Deactivate").
2. **Staff · Deactivated:** Lee's row with "Started 2 Nov 2026 · Deactivated 1 Dec 2026", a muted "Deactivated" badge and "Reactivate".
3. **Empty · Deactivated:** "No deactivated staff."
4. **Add staff dialog:** title "Add staff", text "They need a Kerb account with a confirmed email. They'll set up two-factor the first time they open a staff page." Fields:
   - "Email" (sam.patel@kerb.example);
   - "Display name" (Sam Patel), help "Customers see this, e.g. Sam from Kerb claims.";
   - "Roles": two checkboxes, "Claims handler" (ticked) with "Works on claims and referrals", and "Admin" with "Manages reviews, staff and the audit log".

   Buttons "Cancel" and "Add staff" (primary). Also draw the error state: the Email field with "No account uses that email. They need to sign up first."
5. **Toast** after adding: "Sam Patel added as Claims handler (H-004)", over frame 1.
6. **Change roles dialog:** title "Change Priya Shah's roles", the two checkboxes (both ticked), "Cancel" and "Save roles". Also draw:
   - **Last admin:** Rosa's own dialog, where the Admin checkbox is ticked and disabled with the help line "You can't remove your own admin access."
   - **Refused:** an inline danger alert in the dialog "Kerb needs at least one active admin."
7. **Deactivate dialog:** title "Deactivate Sam Patel?", text "They're signed out now and can't open staff pages. Sam has 3 open claims. They go back to the queue." Buttons "Cancel" and "Deactivate" (danger).
8. **Reactivate dialog:** title "Reactivate Lee Wong?", text "They get back their roles: Claims handler. Their claims stay in the queue." Buttons "Cancel" and "Reactivate" (primary).
9. **Staff changed:** an inline danger alert at the top of the list, "This person changed while you were looking. Reload to see them.", with "Reload".
10. **Confirm it's you:** the existing staff "Confirm it's you" dialog (frame 13 on Account · Web two-factor, `205:4701`) over frame 1, unchanged, to show it appears before a change when the code is over two hours old.
11. **No access** (a claims handler): the console with an empty nav and a card "You don’t have access to staff."

Mobile 390: frames 1, 4 and 7, and the menu open showing both nav items. The rest follow the same rules.
