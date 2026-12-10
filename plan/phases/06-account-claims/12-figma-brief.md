# 6.12 Figma brief: staff spreadsheet imports

**For:** the Figma agent. **Written:** 9 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page (`32:15957`), next to the 6.11b frames. **Spec:** [12-staff-imports.md](12-staff-imports.md).

## What this is

A new staff tool. A **data uploader** uploads the marketing team's numbers each month: weekly paid spend, the comparison sites' statements, and email campaign results, as an Excel workbook (one sheet per dataset) or a CSV. Kerb checks every row. A good file is stored whole; a bad one is rejected with a list of the problems, and nothing is stored. Later, Azure Data Factory collects the stored rows, and the page shows when it has.

The uploader's questions are: *is November's data in? did the pipeline pick it up? what's wrong with my file?* It's a small page. Keep it plain and quiet, like the 6.8c audit log.

## Rules

- **Start from the console frames:** 6.10's queue (`367:16041` / `367:16189` mobile), its dialogs (`367:20626` family), toasts and console menu (`367:23827`), and 6.8c's table and filters (`349:12471`). No new colours; new pieces from existing tokens and components (Table, Select, Dialog, Alert, Badge, Button, Menu, file input from Forms `4:6`).
- **Nav:** add **Imports** after Referrals in the console nav (icon: a sheet or upload glyph from the icon set). For Nadia (uploader only) the nav shows only Imports.
- **Dataset names:** show the plain name with its key in mono beneath or beside it where space allows: "Marketing spend `marketing_spend`". Uploaders need the key because it's the sheet name.
- **Widths:** Web 1440, and Mobile 390 where marked.
- **Name the frames** `6.12 / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes. Times "2 Dec 2026, 09:14" (or "2 Dec, 09:14" in lists); months "November 2026"; counts "52 rows".

## Sample data

Staff: **Nadia Brooks** (H-007, Data uploader), **Rosa Alvarez** (H-001, Admin). Today is 9 Dec 2026.

Uploads, newest first:

| Uploaded | By | Month | File | Status | Datasets |
|---|---|---|---|---|---|
| 9 Dec, 10:41 | Nadia Brooks | November 2026 | `email-nov.csv` · CSV | Checking… | Email campaigns |
| 8 Dec, 16:05 | Nadia Brooks | November 2026 | `kerb-marketing-2026-11-v2.xlsx` · Workbook | Rejected · 3 problems | — |
| 5 Dec, 11:20 | Nadia Brooks | November 2026 | `kerb-marketing-2026-11.xlsx` · Workbook | Accepted | Marketing spend 52 rows · Ready · Collected 6 Dec, 02:00. Comparison site fees 48 rows · Ready · Waiting for the pipeline. Email campaigns 14 rows · Ready · Collected 6 Dec, 02:00 |
| 2 Dec, 09:14 | Nadia Brooks | November 2026 | `kerb-marketing-2026-11-draft.xlsx` · Workbook | Accepted | Marketing spend 50 rows · Replaced by the 5 Dec upload · Collected 3 Dec, 02:00. Comparison site fees 48 rows · Replaced by the 5 Dec upload · Collected 3 Dec, 02:00 |
| 4 Nov, 15:32 | Rosa Alvarez | October 2026 | `kerb-marketing-2026-10.xlsx` · Workbook | Accepted | Marketing spend 61 rows · Ready · Collected 5 Nov, 02:00. Comparison site fees 52 rows · Withdrawn 7 Nov by Rosa Alvarez. Email campaigns 12 rows · Ready · Collected 5 Nov, 02:00 |

The 8 Dec rejected file's problems:

| Sheet | Row | Column | Problem |
|---|---|---|---|
| marketing_spend | 14 | spend_pence | Must be a whole number of pence. Found "1,845.00" |
| comparison_site_fees | 3 | site | Must be one of comparethemarket, gocompare, moneysupermarket, confused. Found "CTM" |
| email_campaigns | 9 | campaign | Must use only a–z, 0–9, - and _. Found "Black Friday!" |

A bigger rejection for the "and more" state: 50 rows shown, then "and 112 more problems. Fix these and upload again to see the rest."

## Frames

### The page (`/staff/imports`)

1. **Imports · List** (Nadia): header "Imports", the line "Upload marketing numbers for the data pipeline. Each file covers one month.", actions **Download template** (secondary, with a chevron) and **Upload file** (primary). A **Dataset** select ("All datasets"). The list as in the sample: each upload is a group, with its header line (month in bold, file name and format, "Nadia Brooks · 5 Dec, 11:20", status badge) and one line per dataset beneath (name and key, rows, status, collection, ⋯ menu). A rejected upload shows "Rejected · 3 problems" and a **View problems** link; the checking one shows a spinner and "Checking…". Status badges: Ready (success), Withdrawn (neutral), Replaced (neutral), Rejected (danger), Checking (info). Collection text is quiet secondary text with a small check or clock icon. Paging as 6.8c. **Web and Mobile** (on mobile each dataset line stacks: name, then "52 rows · Ready", then the collection line).
2. **Filtered to Comparison site fees:** only uploads containing it, and only that dataset's lines.
3. **⋯ menu open** on November's Marketing spend: **Download original**, **Withdraw**. On a replaced or withdrawn line, only Download original.
4. **Empty:** "No uploads yet", "Download the template, fill in a month, then upload it here.", **Download template**.
5. **No access:** as 6.10's (`367:23802`).
6. **Download template menu open:** "Workbook, all datasets (.xlsx)", then "Marketing spend (.csv)", "Comparison site fees (.csv)", "Email campaigns (.csv)".

### Upload dialog

7. **Upload · Empty:** title "Upload a file". File field ("Choose a file", hint ".xlsx workbook or .csv, up to 10 MB"); **Month** select (November 2026 selected); **Upload** disabled until a file is chosen. **Web and Mobile.**
8. **Upload · CSV chosen:** `email-nov.csv` shown with its size; a **Dataset** select appears ("Which dataset is this?", Email campaigns chosen).
9. **Upload · Replace warning (workbook):** `kerb-marketing-2026-11-v3.xlsx` chosen, November 2026; a warning Alert: "November 2026 already has data. This file replaces any of these it contains:" with the list "Marketing spend · 52 rows · 5 Dec", "Comparison site fees · 48 rows · 5 Dec", "Email campaigns · 14 rows · 5 Dec", and "Nothing is replaced unless the file passes every check." Button **Upload and replace**.
10. **Upload · Checking:** the file name, a progress spinner, "Checking every row…", and "You can close this. The list shows when it's done." Button **Close**.
11. **Upload · Imported:** success Alert "Imported for November 2026" with "Marketing spend · 52 rows", "Comparison site fees · 48 rows", "Email campaigns · 14 rows" and "The pipeline will collect these on its next run." Button **Done**.
12. **Upload · Rejected:** danger Alert "We couldn't import this file. Nothing was stored." then the problems table (Sheet, Row, Column, Problem) from the sample, and "Fix these and upload the file again." Buttons **Upload another file** / **Close**. **Web and Mobile** (on mobile each problem is a small card: "marketing_spend · row 14 · spend_pence" then the message).
13. **Upload · Rejected, many problems:** the table scrolls inside the dialog, ending with "and 112 more problems…".
14. **Upload · Couldn't check:** danger Alert "We couldn't check this file. Please try again." (the check crashed), Buttons **Try again** / **Close**.
15. **Upload · Not a spreadsheet:** inline error under the file field: "That file isn't an .xlsx workbook or a UTF-8 CSV."

### Other dialogs and toasts

16. **View problems** (from the list's rejected upload): the same table as frame 12, title "Problems in kerb-marketing-2026-11-v2.xlsx", **Close**.
17. **Withdraw dialog:** "Withdraw marketing spend for November 2026?", "The 52 rows will be removed from the pipeline at its next run. To put data back, upload the month again.", **Cancel** / **Withdraw** (danger).
18. **Toasts:** "Withdrawn: marketing spend, November 2026" and "Imported: 3 datasets for November 2026".

### Elsewhere

19. **Staff · Add staff / Change roles** (6.8b `344:15244`, `344:15436`): the role list gains **Data uploader**, with the line "Uploads marketing data for the pipeline. Can't see claims, referrals or customers."
20. **Console menu · Open (Mobile 390)** for Nadia: only Imports.

## Hand back

The list of node IDs per frame and state, and anything you couldn't draw from this data.
