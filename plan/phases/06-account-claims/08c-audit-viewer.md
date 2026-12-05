# 6.8c Audit viewer

**Status:** done (E2E passed locally on `dev`, with dev's chain intact, 4 Dec 2026; preview checked by Damion, including a phone, 5 Dec 2026). Approved by Damion, 4 Dec 2026 (verify on the spot; customers found by exact email); Figma drawn 4 Dec 2026 (frames below).
**Phase:** 06-account-claims

## Goal

An admin opens `/admin/audit` in 6.8's staff console and reads the audit log: who did what, to which record, and when. They filter by person, action, record and date, page through the results, and press **Verify chain** to show the log hasn't been tampered with. Each row on `/admin/users` gets a **View activity** link that opens the log filtered to that person.

**Why:** the audit log has been written since 4.5 (staff views, staff changes, policy changes, account closures, review decisions), but only a script can read or verify it. Admins need it for every kind of question an audit answers (Damion, 4 Dec 2026):
- what one person did (a staff member's activity, or a customer's);
- what happened to one record (a claim, a policy, a review);
- answering a complaint or a regulator, with proof the record is intact.

So person, record, action and date are equal filters that combine, and none leads.

## Approaches

- **Verify on the spot** (chosen, Damion, 4 Dec 2026). The button calls a server function that walks the chain (`verifyAuditChain`) and then checks the daily R2 anchors (`verifyAgainstAnchors`), and shows the answer. Measured on `dev` (4 Dec 2026): 1,169 rows and 2 anchors pass in about 12 seconds including script start-up, so the check itself is a second or two. The limit is the function timeout once the log holds a few hundred thousand rows; then the check moves to a background job (below).
- **A background job** that the button queues, with the page showing the latest result and the daily anchor job verifying every night. Not now: it builds a stored result, a pending state and a refresh for a size problem that doesn't exist yet. It's the way to go when the on-the-spot check gets slow (see "Later").
- **Check only rows added since the last check.** Rejected: it misses a change to an older row, which is the point of the check.
- **Person filter: staff and customers** (chosen, Damion, 4 Dec 2026). Staff from a list; customers by typing their exact email, looked up as Add staff does (6.8b), because a complaint starts from the customer, not a record id.

## What exists already

- **The table** ([audit.ts](../../../src/server/db/schema/audit.ts)): `audit_log` with `id` (identity, ascending with time), `created_at` (strictly ascending, `nextCreatedAt`), `actor_user_id` (null = the system), `actor_role` (the role at the time: `customer`, sorted staff roles joined with a comma, or null), `action`, `entity_type`, `entity_id`, `changes` (jsonb, field names and non-personal values only), `reason`, `request_id`, `ip_hash`, `prev_hash`, `key_version`, `hash`. No foreign keys to people: a deleted account's rows keep only its user id. Indexed on `(entity_type, entity_id)`, `actor_user_id`, `action` and `created_at`.
- **Actions** ([actions.ts](../../../src/server/audit/actions.ts)): 38 actions, each with its `entityType` and a plain-English `description` written for this viewer. Entity types today: `user`, `policy`, `claim`, `review`, `file`, `quote_item`, `customer`, `checkout_session`.
- **Verification:** `verifyAuditChain(db, keys)` ([verify.ts](../../../src/server/audit/verify.ts)) returns `{ok, rows, lastId, lastHash}` or `{ok: false, rowId, reason}` (`bad_genesis`, `broken_link`, `unknown_key_version`, `hash_mismatch`). `verifyAgainstAnchors(db, store)` ([anchor.ts](../../../src/server/audit/anchor.ts)) returns `{ok, anchors, otherChains}` or `{ok: false, anchor, reason}` (`anchor_unreadable`, `anchor_row_missing`, `anchor_hash_mismatch`). Both take a `Queryable` (`getDb().$client`). `scripts/audit-verify.ts` runs both.
- **Permission:** `audit.read` (admin only) is defined in [permissions.ts](../../../src/server/auth/permissions.ts) and not yet used.
- **The console** ([StaffConsole](../../../src/features/staff/)): `StaffConsoleData.nav` lists the built tools; the layout imports no server functions; routes pass their server calls in (`QueueActions`, `StaffActions`). `/admin/users` ([users.tsx](../../../src/routes/_staff/admin/users.tsx)) shows the no-access card pattern.
- **Email lookup:** 6.8b's `staffAddMember` matches an account by exact email (trimmed, case-insensitive).

## Decisions

1. **Route:** `/admin/audit` under the `_staff` guard and `/admin` layout. The nav gains **"Audit log"**, shown only with `audit.read`, with no badge. A claims handler who opens the URL sees "You don't have access to the audit log." in the console, as 6.8 and 6.8b do.
2. **Filters live in the URL**, so "View activity" lands filtered and an admin can share a link to a view:
   - `person`: a user id;
   - `action`: one action (`staff.deactivated`) or a whole area (`staff`);
   - `type` and `id`: a record (`type` alone filters by record type);
   - `from` and `to`: days (`2026-12-01`), inclusive, in UK time (Europe/London);
   - `before` / `after`: the paging cursor (decision 4).

   A value that doesn't parse is dropped (the route's `validateSearch` `.catch`), never an error page. Every filter combines with AND.
3. **The person filter** matches rows the person **did** (`actor_user_id`) **or rows about their account** (`entity_type = 'user'` and `entity_id` = them, e.g. `account.closed` by the system, `staff.added` by an admin). Rows about records they own (their claims, their policies) are not included; the record filter covers those. *(My call: pulling in owned records needs an ownership join for each record type.)* Choosing a person:
   - **Staff:** a list of every staff member, active and deactivated, as "Rosa Diaz (H-002)", deactivated ones marked.
   - **Customer:** an email field. The email is sent to the server, matched exactly (trimmed, case-insensitive), and turned into the user id; the URL holds **only the id, never the email** (URLs end up in logs and history). No account: "No account uses that email." A deleted account can't be found by email; it's reached by its id, from a row (below) or a link.
   - The chosen person shows as a removable chip: the staff name and code, or "Customer account" with a short id. *(My call: the chip doesn't echo the email back after a reload.)*
4. **The list:** newest first, **50 rows a page**, keyset paging on `id` (`before` = older than this row, `after` = newer). Buttons **Newer** and **Older**, each hidden at its end, and "Back to newest" when on an older page. No total count and no page numbers: counting a filtered log gets slower as it grows. *(My call.)*
5. **Each row shows:**
   - the time ("4 Dec 2026, 14:02:31", UK time) and the row number (#842), which the verify result refers to;
   - **the actor:** staff by display name and code; "Customer"; "System" for a null actor; "Closed account" when the user has an `account_closures` row with `closed_at` set (closing keeps the `users` row but scrubs it, so the email lookup won't find them either); "Deleted account" when the user no longer exists. *(Builder check, my call.)* Then the role at the time from `actor_role` ("Admin", "Claims handler", "Admin, Claims handler", "Customer"). The actor is a link that sets the person filter;
   - **the action:** its description ("An admin deactivated a staff member, ending their sessions") with the action name in small type (`staff.deactivated`);
   - **the record:** type and id ("Claim c_19a…", full id on hover and in the expanded row), a link that sets the record filter.

   **Expanding a row** shows `changes` as field / value pairs (a field recorded by name only shows "changed"), `reason`, and `request_id`. Not shown: `ip_hash`, `prev_hash`, `hash`, `key_version` (nothing an admin can act on). *(My call.)* At phone width the rows become cards.
6. **Names:** actor and person names come from `staff_members` (active and deactivated). Customers are never shown by name or email in the list. *(My call: a customer's name in a list of thousands of rows is personal data the question rarely needs; the id plus their records answers it.)*
7. **The action filter** is a list grouped by area (Account, Claim, Policy, Review, Staff, …), each area with an "All claim actions"-style entry, built from `AUDIT_ACTIONS`. The record type list is built from the entity types in `AUDIT_ACTIONS`.
8. **Verify chain:**
   - The button runs `verifyAuditChain` then, if the chain is intact, `verifyAgainstAnchors`, on the server. While it runs, the button says "Checking…" and is disabled.
   - **Intact:** "Chain intact. 1,169 rows checked, 2 daily anchors match. Checked 4 Dec 2026, 14:02."
   - **Broken:** "Chain broken at row #842: this row was changed after it was written." with a link "Show row #842" (sets `before` to 843). The reasons in plain English:
     - `hash_mismatch`: "this row was changed after it was written";
     - `broken_link`: "the row before it is missing or was changed";
     - `bad_genesis`: "the first row was replaced";
     - `unknown_key_version`: "it was signed with a key this server doesn't have";
     - an anchor failure: "the newest rows were deleted or rolled back (daily anchor of 3 Dec 2026 doesn't match)" for a missing row or a mismatched hash, and "a daily anchor couldn't be read" when unreadable.
   - Anchors from an earlier chain (a rebuilt database) are set aside, as the script does, and mentioned: "1 anchor from an earlier database set aside."
   - **Each check is audited:** a new action `audit.verified` (entity type `audit_log`, entity id the last row checked) with `{ok, rows, anchors}` or `{ok, failedRowId, reason}`. So the log records who checked it and when. The check runs **outside** a transaction; only the audit row is written in one.
   - **Last check:** above the button, "Last checked 3 Dec 2026, 09:14 by Rosa Diaz: intact", from the newest `audit.verified` row. *(My call: cheap, and it's what a regulator asks.)*
   - **Not fresh-gated** and no 2FA prompt beyond the staff guard: it changes nothing. *(My call.)*
9. **Opening the viewer is not audited.** Every filter change would add a row. Only Verify chain writes one. *(Decided with Damion, 4 Dec 2026.)*
10. **View activity:** each row on `/admin/users`, both tabs, gets a "View activity" link to `/admin/audit?person=<userId>`.
11. **Server functions** in `src/server/data/audit-viewer.ts`, all `audit.read`:
    - `auditList({filters, cursor})`: the page of rows with actor names resolved, and the cursors for Newer and Older.
    - `auditFindPerson({email})`: the user id, or the not-found error. Rate limited as a lookup *(my call: it reveals whether an email has an account; admins only, but cheap to guard)*.
    - `auditPersonLabel({userId})`: the chip's label.
    - `auditStaffPeople()`: every staff member for the person picker (added in the plan).
    - `auditLastCheck()`: the newest `audit.verified` row.
    - `auditVerify()`: written by hand, not with `defineWrite`, because `defineWrite` runs everything in one transaction (10 s statement timeout) and the walk must run outside it. It checks `audit.read`, walks the chain and anchors on `getDb().$client`, then writes the `audit.verified` row in its own short `withTx`. No idempotency key: a repeated click is simply another check, and is audited as one. *(Builder check, my call.)*
    - Each joins the permission suite: a customer and a claims handler are refused every function.
12. **No schema change and no migration.** The existing indexes serve every filter; the person filter is an `OR` of two indexed conditions. If a plan shows a slow filtered page on `dev`, a combined index is added in this slice (noted in the build notes).

## Later

- **Move Verify chain to a job** when a check on production takes longer than about 60 seconds: a 4.11 job, with the page showing the latest result and the daily anchor job verifying every night (approach B).
- **Composite indexes for filtered pages** (checkpoint review 1): `(actor_user_id, id)`, `(entity_type, entity_id, id)` and `(action, id)` in place of the lone `action` index, so a rare filter with `order by id desc limit 51` never walks the primary key. Not needed at today's size (about 1,200 rows on `dev`); add them when a filtered page is slow.
- Links from a record to its staff page (a claim to 6.10's claim page, a referral to 6.11's), as those pages are built.
- Exporting a filtered view (CSV) for a regulator.

## Not in 6.8c

- Editing or deleting audit rows (impossible by design, 4.5b).
- Pulling a person's owned records into the person filter (decision 3).
- A total count or page numbers (decision 4).
- Showing customers' names or emails in the list (decision 6).

## Figma

Drawn 4 Dec 2026 from [08c-figma-brief.md](08c-figma-brief.md), on High Fidelity Wireframes `32:15957`, in 6.8's console with "Reviews", "Staff" and "Audit log" in the nav.

| Screen | Web 1440 | Tablet 768 | Mobile 390 |
|---|---|---|---|
| Audit log · Newest | `349:12471` | `349:12498` | `349:12509` |
| Audit log · Filtered, older page, details | `349:13132` | | `349:13430` |
| Person picker (mobile: the filters sheet) | `349:13624` | | `349:13882` |
| Customer lookup · Not found | `349:14055` | | |
| Customer lookup · Rate limited | `349:14262` | | |
| Action filter · Grouped by area | `349:14601` | | |
| Verify chain · Checking | `349:14847` | | |
| Verify chain · Intact, earlier anchors set aside | `349:15082` | | `349:15317` |
| Verify chain · Chain broken (hash mismatch) | `349:15437` | | `349:15715` |
| Verify chain · Broken link | `349:17660` | | |
| Verify chain · Bad genesis | `349:17896` | | |
| Verify chain · Unknown signing key | `349:18132` | | |
| Verify chain · Daily anchor mismatch | `349:15838` | | |
| Verify chain · Daily anchor unreadable | `349:16065` | | |
| Verify chain · Empty log verified | `349:16292` | | |
| Audit log · Empty results | `349:16634` | | `349:16847` |
| Audit log · No access | `349:16944` | | `349:17165` |
| Staff · View activity · Active | `349:17272` | | `349:17434` |
| Staff · View activity · Deactivated | `349:17571` | | |

## In scope

- `audit-viewer.ts`, the `audit.verified` action, permission-suite rows.
- `StaffConsoleData.nav.audit`, the `/admin/audit` route and `src/features/staff/audit/` (filters, list, row, verify panel, no-access card).
- "View activity" on `/admin/users`.
- The brief and `plan/figma.md` rows.

## Tests

| Kind | What |
|---|---|
| Integration | `auditList`: newest first, 50 a page, Older/Newer cursors meet without gaps or repeats; each filter alone and combined (person as actor and as the user entity, action and area, record type and id, from/to on UK day edges); actors resolved to staff, "Customer", "System", "Closed account", "Deleted account". `auditFindPerson`: exact match ignoring case and spaces, unknown email refused. `auditVerify`: intact chain → ok with row and anchor counts and one `audit.verified` row; a row altered (owner connection, triggers off) → `hash_mismatch` at that row, still audited; an anchor whose row is gone → anchor failure. `auditLastCheck` returns the newest check. Customer and claims handler refused every function |
| Component | Nav shows "Audit log" only with access. Filters write the URL and read it back; a bad value is dropped. Person: staff list, email lookup error, chip and remove. Row expand shows changes, reason, request id. Paging buttons hide at the ends. Verify: checking, intact, broken (with the plain reason and "Show row"), last-check line. No-access card |
| E2E | An admin made as in 6.8 (`makeStaffAdmin`, 2FA; it writes no audit row). Verify chain → "Chain intact" and the last-check line names them. From `/admin/users`, "View activity" on their own row → the list shows that `audit.verified` row. Filter by the action `audit.verified` and by record type → the same row. Clean up with `deactivateStaff`. axe on the list, filters and verify result at 390, 768 and 1440px |

## Done when

- An admin can read the log on `/admin/audit`, filtered by person (staff or customer email), action, record and date, and page through it.
- Verify chain shows intact or the first broken row in plain English, and each check is audited.
- "View activity" on `/admin/users` opens that person's activity.
- Preview checked by Damion, including a phone.

## Notes from the build

- **Where the code is:**
  - Data: `src/server/data/audit-viewer.ts` (`auditList`, `auditStaffPeople`, `auditFindPerson`, `auditPersonLabel`, `auditLastCheck`, `auditVerify`).
  - UI: `src/features/staff/audit/` (`AuditLog`, `AuditFilters`, `PersonPicker`, `AuditRowItem`, `NoAuditAccess`, `catalog.ts` for what the filters accept, `search.ts` for the URL, `format.ts` for the copy). Route: `src/routes/_staff/admin/audit.tsx`.
  - E2E: `e2e/audit-viewer.spec.ts`.
- **Changed from the approved spec:**
  - **The frames win on layout:** a table on a wide screen and cards on a phone; on a phone "Filters (n)" folds the panel in place, not a sheet; dates are `yyyy-mm-dd` text fields (a bad one says "Use yyyy-mm-dd, e.g. 2026-12-03."); the nav icon is a clock; a chip's remove button reads "Remove {chip}" (the shared `Tag`).
  - **Record id waits for a record type** (checkpoint review 2): an id alone filtered nothing.
  - **An area matches its listed actions, and a person is two indexed lookups** (checkpoint review 1), rather than `LIKE 'area.%'` and an `OR`. Days outside 2000–2100 are dropped: Postgres can't add a day to 31 Dec 9999.
  - **Verify chain is marked as a write** (`kind: "write"`), so the permission suite's census of reads skips it; its refusals are tested in its own file.
- **Final review** (no Critical): a NUL byte in `person` or `id` is now dropped (Postgres refuses it, so the page errored), and changing the record type clears the old id. The anchor-mismatch sentence stays as the frame has it: a rollback followed by new writes is exactly what a mismatched anchor hash means.
- **Calls made in the build:**
  - `auditStaffPeople` added for the person picker.
  - Row links (actor, record) keep the other filters and drop the cursor; ctrl, cmd and middle clicks open a new tab.
  - A check or a lookup that fails says so ("We couldn’t run the check. Try again in a minute.", "We couldn’t look that up. Try again."), so a failed check never looks like a quiet pass.
  - A filter applied by leaving a field isn't lost to a click that lands before the URL catches up.
  - Explicit table roles on the rows, for Safari's card layout on a phone.
- **Deferred minors** (from the two checkpoint reviews):
  - Composite indexes `(actor_user_id, id)`, `(entity_type, entity_id, id)` and `(action, id)`: see "Later".
  - The closed-account check runs for staff and system rows too (at most 51 a page, indexed).
  - Opening the Person picker leaves focus on its button (Tab reaches the panel next).
  - An old Verify result stays shown across filter changes while the last-check line refreshes.
  - A typed but unfound email stays in the picker's state after it closes.
  - On a phone, folded filters show only their count, not the chips.
  - Every filter change also re-reads the staff list and the last check.
  - From the final review: a `to` before `from` quietly shows nothing; a row whose action or record type later leaves `AUDIT_ACTIONS` loses its area and record filters; Verify chain has no rate limit or `maxDuration` yet (see "Later").
  - 6.8b's `staff-users.css` uses `outline: 2px solid var(--focus-ring)`, but `--focus-ring` is a box-shadow value, so those outlines don't draw (pre-existing).
- **Preview check (Damion, 5 Dec 2026):** the list, a person and record filter (one row), Verify chain ("Chain intact. 1,171 rows checked, 2 daily anchors match … 1 anchor from an earlier database set aside", the last-check line naming him), the phone cards with "Filters (0)", and a customer found by email (the URL held only the id; their sign-out, two-factor, phone and purchase rows listed). The chips first drew dark green, the shared tag's "selected" style; they now draw light green as the frames do (5a77a66).
