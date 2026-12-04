# 6.8b Admin users

**Status:** done (E2E passed locally on `dev`, 3 Dec 2026; preview checked by Damion, including a phone, 4 Dec 2026; merged in #131). Approved by Damion, 3 Dec 2026; Figma drawn (Damion chose reactivation, one page with dialogs, and the 6.8c/6.10 follow-ups below).
**Phase:** 06-account-claims

## Goal

An admin opens `/admin/users` in 6.8's staff console and manages who is staff:
- **Add staff:** make an existing, verified account a claims handler, an admin or both, with a display name. The next free staff code (`H-###`) is given automatically.
- **Change roles** of an active staff member.
- **Deactivate** a staff member: sets `deactivated_at`, signs them out everywhere, and returns their open claims to the queue.
- **Reactivate** a deactivated staff member: clears `deactivated_at`, keeping their staff code and roles.

Nothing is ever deleted, and every change writes an audit row.

**Why:** today the only way to make staff is the `auth:make-admin` script (admins only), and the only way to deactivate someone is SQL. 6.10 and 6.11 need claims handlers, and someone leaving must lose access from the console, at once, with a record of who did it.

## Approaches

- **One page with dialogs** (chosen, Damion, 3 Dec 2026). A list of staff with Add, Change roles, Deactivate and Reactivate as dialogs, the pattern 6.8's queue uses. The deactivate dialog shows what will happen ("Sam has 3 open claims. They go back to the queue.").
- **A list plus a page per staff member** (`/admin/users/$id`), with roles, dates, open claims and actions. Not now: nothing in 6.8b needs the room. Its main value comes from later slices instead (Damion, 3 Dec 2026):
  - 6.8c adds a "View activity" link on each staff row, to `/admin/audit` filtered by that person.
  - 6.10 may add a page per handler with their open claims, once there's workload to show.
- **Mistaken deactivation: reactivate** (chosen, Damion, 3 Dec 2026), not "make a new account". `deactivated_at` holds only the latest deactivation; earlier ones are in the audit log.

## What exists already

- **Tables** ([staff.ts](../../../src/server/db/schema/staff.ts)):
  - `staff_members`: `user_id` (pk, `RESTRICT` from users), `display_name` (what customers see, e.g. "Sam from Kerb claims"), `staff_code` (unique, `^H-[0-9]{3}$`), `started_at`, `deactivated_at` (null, or after `started_at`), `updated_at` (trigger, the data watermark). The data contract drops `display_name`.
  - `staff_roles`: one row per role (`claims_handler`, `admin`), append-only: granted and removed, never edited. A removal lands in `deleted_rows` through `staff_roles_record_delete`.
- **Permissions** ([permissions.ts](../../../src/server/auth/permissions.ts)): `staff.manage` is admin only and not yet used.
- **Deactivation already bites per request:** the actor loader ([actor.ts](../../../src/server/auth/actor.ts)) treats a staff member with any `deactivated_at` as a plain user, and the actor is built fresh on every request. A role change also takes effect on the next request.
- **Sign out everywhere** ([sessions.ts](../../../src/server/auth/sessions.ts)) deletes the user's `sessions` rows in our own transaction with an audit row, rather than Better Auth's endpoint.
- **make-admin** ([make-admin-core.ts](../../../scripts/make-admin-core.ts)) refuses an unknown or unverified email and an existing staff member, takes `max(code) + 1`, and writes `staff.added` with `{roles}`.
- **Claims** have `assigned_handler_id` (to `staff_members`). **Referrals have no assignee**, so there is nothing to return for them (see decision 9).
- **The console** ([StaffConsole](../../../src/features/staff/), `getStaffConsole` in [review-moderation.ts](../../../src/server/data/review-moderation.ts)): the nav lists built tools the person may use, from `StaffConsoleData.nav`. The layout imports no server functions; the route's loader passes everything.
- **Audit actions:** `staff.added` exists. No others for staff.

## Decisions

1. **Routes:** `/admin/users?status=active|deactivated`, defaulting to `active`, under the `_staff` guard and `/admin` layout. The nav gains **"Staff"**, shown only with `staff.manage`, with no count badge. A claims handler who opens the URL sees "You don't have access to staff." in the console, as 6.8 does for reviews.
2. **The list** has two tabs with counts, **Active** and **Deactivated**, sorted by display name. No paging: codes stop at 999, so every staff member fits on one page. Each row shows:
   - display name and staff code;
   - the account's email (staff see each other's work email here; it's how an admin tells two Sams apart);
   - role badges ("Admin", "Claims handler");
   - "Started 2 Dec 2026", and on Deactivated, "Deactivated 3 Dec 2026";
   - the signed-in admin's own row says "You".

   Actions per row: Active: "Change roles" and "Deactivate". Deactivated: "Reactivate". At phone width the rows become cards.
3. **Add staff** opens a dialog: email, display name, and roles as two checkboxes (at least one).
   - The email must match an account exactly (case-insensitive, trimmed). There is no searching or browsing customers.
   - Refusals, shown on the field: no account with that email ("No account uses that email. They need to sign up first."), email not verified ("That account hasn't confirmed its email yet."), an account that has asked to close or is closed ("That account is being closed.", *my call*: a staff row would block the user delete, since `staff_members` is `RESTRICT`), already staff ("They're already staff." or, if deactivated, "They're deactivated staff. Reactivate them instead.").
   - Display name: trimmed, 1 to 40 characters. Help text: "Customers see this, e.g. Sam from Kerb claims."
   - The code is `max + 1` as in make-admin, with the unique constraint catching a race (retry once, then fail). 999 used: "No staff codes left." (*my call*)
   - The toast: "Sam Patel added as Claims handler (H-004)". They set up 2FA when they first open a staff page, through the existing guard.
4. **Change roles:** a dialog with the two checkboxes, pre-ticked. At least one must stay ticked; to remove all access, deactivate. Saving inserts added `staff_roles` rows and deletes removed ones (the delete reaches `deleted_rows`). Display names can't be edited in 6.8b (*my call*; it'd be one more field and dialog, and nobody's asked).
5. **Deactivate:** a confirm dialog: "Deactivate Sam Patel?", "They're signed out now and can't open staff pages. Sam has 3 open claims. They go back to the queue." (the claims line only when there are some). Button "Deactivate" (danger). In one transaction:
   - set `deactivated_at = now()`;
   - delete all their `sessions` rows (as sign out everywhere does), so they're signed out of the customer side too;
   - set `assigned_handler_id = null` on their claims in `received`, `assessing` or `approved` (open claims; drafts have no handler; `declined` and `settled` keep their handler as history), **bumping each claim's `version`**, so an edit made on the old view is refused as stale in 6.10 (*my call*);
   - a signed-out session may still *look* signed in on the customer side for up to 5 minutes (Better Auth's cookie cache, as with sign out everywhere). Every data read and every staff page is refused at once, because the actor is loaded from the database;
   - for each returned claim, an internal `claim_events` row of type `note` ("Returned to the queue: Sam Patel was deactivated"), so 6.10's history explains the gap (*my call*);
   - audit `staff.deactivated` with `{revokedSessions, returnedClaims}`.

   Their roles stay, so a reactivation gives back the same access.
6. **Reactivate:** a confirm dialog: "Reactivate Sam Patel?", "They get back their roles: Claims handler. Their claims stay in the queue." Clears `deactivated_at`; audit `staff.reactivated` with `{roles}`. Claims are not reassigned.
7. **Guards** (each refused on the server, and the UI hides or disables the button with the reason):
   - An admin can't deactivate themselves or remove their own admin role ("You can't remove your own admin access.").
   - **The last active admin** can't be deactivated or lose the admin role ("Kerb needs at least one active admin."). Only admins with 2FA turned on count, so the console always keeps someone who can open it; a newly added admin counts once they've set up 2FA (*my call*). Counted inside the transaction under a lock that every staff write takes (an advisory transaction lock, *my call*), so two admins demoting each other at once can't both succeed.
   - **Stale decisions:** each write sends what the admin saw (Change roles: the roles; Deactivate: active; Reactivate: deactivated). If the row no longer matches, nothing is written and the answer is `STAFF_CHANGED`: "This person changed while you were looking. Reload to see them.", as 6.8's `REVIEW_CHANGED`.
8. **Server functions** in `src/server/data/staff-admin.ts`, all `staff.manage`:
   - Reads: `staffListMembers({status})` returns the rows above and both counts; `staffOpenClaimCount({userId})` for the deactivate dialog.
   - Writes (`defineWrite`, idempotent with keys `staff.add`, `staff.roles`, `staff.deactivate`, `staff.reactivate`; no rate limit, as 6.8): `staffAddMember`, `staffChangeRoles`, `staffDeactivate`, `staffReactivate`.
   - Each write and its audit row in one transaction. Audit actions: `staff.added` (existing, now with an actor, `{roles}`), `staff.roles_changed` (`{added, removed}`), `staff.deactivated`, `staff.reactivated`. Entity is the user. No email or name in `changes`.
   - **Fresh session:** writes call `requireFresh` (code given within 2 hours). On `SESSION_NOT_FRESH` the page opens the existing "Confirm it's you" dialog ([ConfirmDialog.tsx](../../../src/features/auth/two-factor/ConfirmDialog.tsx), Figma 13, built for staff actions). A right code stamps the session, and the same write is retried with the same idempotency key. *(Builder check: the `/login/two-factor` page redirects a session that already gave a code, so a link there wouldn't work.)*
   - The idempotency hash for `staffAddMember` is taken over the email's hash, not the plain email (6.3's `hashPayload` rule for personal data).
   - Each joins the permission suite: a customer and a claims handler are refused every function.
9. **Not in 6.8b:**
   - **Referrals back to the queue:** referrals have no assignee. If 6.11 adds one, its deactivation step joins `staffDeactivate` then (note added to 6.11's row).
   - The `data_uploader` role: 6.12 adds it to the checkboxes (already in its row).
   - Editing display names, a page per staff member, the "View activity" link (6.8c), reassigning claims to a named handler (6.10), emailing the person, inviting someone who has no account.
   - No schema change and no migration.

## Figma

Drawn 3 Dec 2026 from [08b-figma-brief.md](08b-figma-brief.md), on High Fidelity Wireframes `32:15957`, in 6.8's console with "Reviews" and "Staff" in the nav. Actions are buttons on each row; on a phone the rows are cards.

| Screen | Web 1440 | Mobile 390 |
|---|---|---|
| Staff · Active ("You" on Rosa's row, no Deactivate) | `344:14651` | `344:14849` |
| Staff · Deactivated | `344:15018` | |
| Empty · Deactivated | `344:15082` | |
| Add staff · Default | `344:15244` | `344:16944` |
| Add staff · Email not found | `344:15308` | |
| Staff · Added toast | `344:15372` | |
| Change roles · Priya Shah | `344:15436` | |
| Change roles · Own admin access (disabled) | `344:15500` | |
| Change roles · Refused (last admin) | `344:15564` | |
| Deactivate · Confirm (3 open claims) | `344:15628` | `344:17126` |
| Reactivate · Confirm | `344:15692` | |
| Staff · Changed (inline alert, "Reload") | `344:15756` | |
| Confirm it's you · Required | `344:15820` | |
| Staff · No access (claims handler) | `344:15931` | |
| Console menu · Open | | `344:17255` |

## In scope

- `staff-admin.ts` and the four audit actions; permission-suite rows.
- `StaffConsoleData.nav.staff`, the `/admin/users` route and `src/features/staff/users/` (list, dialogs, no-access card).
- The brief and `plan/figma.md` rows.
- Plan edits: 6.8b's row drops referrals; 6.8c's row gains "View activity" per staff row; 6.10's row notes a possible page per handler; 6.11's row notes joining deactivation if referrals get an assignee.

## Tests

| Kind | What |
|---|---|
| Integration | Add: unknown, unverified, closing or closed, and existing staff (active or deactivated) refused; the next code is given; roles and one `staff.added` row with the actor. Change roles: rows added and removed, a removal lands in `deleted_rows`, `staff.roles_changed`; zero roles refused. Deactivate: `deactivated_at` set, every session gone, only open claims unassigned with `version` bumped and an internal note each, drafts/declined/settled untouched, one audit row; the deactivated person's next actor is a plain user. Reactivate: cleared, roles kept, claims not reassigned. Own deactivation and own admin removal refused; last admin refused (an admin without 2FA doesn't count), including two admins demoting each other at once (one wins). Stale input gives `STAFF_CHANGED` and writes nothing. Replays give the same answer once. A not-fresh session is refused. Customer and claims handler refused every function |
| Component | Nav shows "Staff" only with access. Tabs and counts. "You" row has no Deactivate or admin untick. Add dialog validation and field errors. Deactivate dialog shows the open-claims line only when there are some. `STAFF_CHANGED` gives the reload message. Not-fresh shows the confirm link. No-access card. Focus and Escape in every dialog |
| E2E | An admin made as in 6.8 (`makeStaffAdmin`, 2FA through the staff set-up). A second fresh account, signed in in its own browser context. The admin adds it as a claims handler → changes roles to add admin → deactivates it → the second context's next page goes to log in. Reactivate it → it can sign in again (with its 2FA). Clean up with `deactivateStaff`. axe on the list and each dialog at 390, 768 and 1440px |

## Done when

- An admin can add staff, change roles, deactivate and reactivate from `/admin/users`, each audited, with the guards above.
- A deactivated person is signed out at once and their open claims are back in the queue.
- Preview checked by Damion, including a phone.

## Notes from the build

- **Where the code is:**
  - Data: `src/server/data/staff-admin.ts` (`staffListMembers`, `staffOpenClaimCount`, `staffAddMember`, `staffChangeRoles`, `staffDeactivate`, `staffReactivate`).
  - UI: `src/features/staff/users/` (`StaffList`, `AddStaffDialog`, `RolesDialog`, `ConfirmStaffDialog`, `RoleChoices`, `NoStaffAccess`, `use-staff-write.ts`). Route: `src/routes/_staff/admin/users.tsx`.
  - E2E: `e2e/staff-admin.spec.ts`, with `sessionCount` in `e2e/db.ts`.
- **Changed from the approved spec:**
  - **The acting admin is checked again under the staff lock** (checkpoint review 1). The actor is read when the request begins, so an admin deactivated or demoted while their request waited would otherwise still finish a change. They now get FORBIDDEN. This makes the last-admin guard (decision 7) unreachable through a single write: the actor is always a usable admin, and the self guard covers them. The guard stays as a backstop.
  - **The add response holds ids only** (`userId`, `staffCode`, `roles`), because idempotency rows keep responses for 24 hours. The toast uses the name the admin typed.
- **Calls made in the build:**
  - Role badges and role sentences put Admin first, as the frames do.
  - Deactivate waits for the open-claim count, so the admin always sees the claims line before confirming.
  - "Enter their email." for an empty email field (not in the spec's list).
  - Saving unchanged roles succeeds with no audit row.
  - The E2E waits for a dialog's open animation before axe: mid-fade, axe reads the hint text as too faint.
- **Deferred minors** (from the two checkpoint reviews):
  - `make-admin` and Add staff racing for one code can deadlock (Postgres aborts one; re-run `make-admin`).
  - Reactivate doesn't re-check a closure (a deactivated staff row already blocks the account's deletion).
  - The concurrency test doesn't prove the two calls overlapped.
  - Dialogs can be closed with Escape while a change is in flight; a refusal then lands in a closed dialog (the list still refreshes on success).
  - The open-claim count's `.then` doesn't catch a malformed answer, which would leave Deactivate disabled.
  - The claims line clears while the Deactivate dialog closes; a screen reader may miss it if it loads after opening.
  - After a deactivate or reactivate the row leaves the tab, so focus falls to the page.
  - An idle dialog stores an unused idempotency key.
- **Final review** (no Critical or Important). Deferred:
  - `make-admin` creating the same person's staff row during an Add gives an error page rather than "They're already staff.".
  - The returned-claim note keeps the deactivated person's display name in internal `claim_events`.
  - The list and its tab counts are two reads, so a count can be off by one during a concurrent change.
- **Preview check (Damion, 4 Dec 2026):** the list, the phone cards, Add staff (his own account, H-011), Deactivate and Reactivate all as drawn.
  - Deactivating the seed's handler ("Sam from Kerb claims", H-001) on `dev`, which is also staging, returned its 58 open claims to the queue. Reactivating doesn't give them back (decision 6). To restore them, reassign the claims whose internal note reads "Returned to the queue: Sam from Kerb claims was deactivated" and that are still unassigned. Test deactivation on a fresh account, not the seed's staff.
