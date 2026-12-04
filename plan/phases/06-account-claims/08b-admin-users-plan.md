# 6.8b Admin users Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin opens `/admin/users` in the staff console and adds staff, changes their roles, deactivates them (signed out, open claims back to the queue) and reactivates them, each audited, with guards so the console can never lose its last usable admin.

**Architecture:**
- **Data layer:** `src/server/data/staff-admin.ts` holds the reads (`staffListMembers`, `staffOpenClaimCount`) and four writes on `defineWrite`. Every write takes one advisory lock (`STAFF_LOCK_KEY`) first, so the last-admin count and the change are one serial step. The fresh-session check runs in `defineWrite`'s `before`, so a refusal rolls nothing back and the same key can be retried after "Confirm it's you".
- **Console:** `StaffConsoleData.nav` gains `staff: {} | null`, and the nav shows "Staff" below "Reviews".
- **UI:** `src/features/staff/users/` (`StaffList`, `AddStaffDialog`, `RolesDialog`, `ConfirmStaffDialog`, `NoStaffAccess`) takes data and server calls as props, like 6.8's queue. On a not-fresh answer the page opens the existing `ConfirmDialog` (4.6) and retries.

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [08b-admin-users.md](08b-admin-users.md). **Brief:** [08b-figma-brief.md](08b-figma-brief.md). **Frames:** the spec's Figma table (`344:14651` to `344:17255`).

## Global Constraints

**Branch and commits:**
- Branch `slice/6.8b-admin-users`, from `staging` (made, not pushed). The spec, brief and frame IDs are committed. The first commit of this plan carries the plan itself.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- **No migration.** Nothing needs applying to `dev`.
- Don't run browser tests or `vp build` while `vp dev` is up. After `tsr generate`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`.
- Before pushing, run the browser project together: `vp test --project "component (chromium)"`. The users components import no server functions; the route passes them in.
- Before the E2E, check port 3000 and use your own server's port.

**Figma:** where a frame and this plan disagree on copy or layout, the frame wins. Record the difference in the spec's "Notes from the build".

**Values (from the spec, verbatim):**
- **Permission:** every read and write needs `staff.manage`. Roles offered: `claims_handler`, `admin` (from `staffRoles` in `values.ts`, so 6.12's `data_uploader` joins by itself).
- **Open claims:** `OPEN_CLAIM_STATUSES` (`received`, `assessing`, `approved`) from `#/server/account/constants`.
- **Staff code:** `H-` + three digits, `max + 1`; 999 used means no codes left.
- **Display name:** trimmed, 1–40 characters.
- **Writes and idempotency actions:** `staffAddMember` `staff.add` (hash over an HMAC of the email, 6.3's `hashPayload` pattern), `staffChangeRoles` `staff.roles`, `staffDeactivate` `staff.deactivate`, `staffReactivate` `staff.reactivate`. No rate limit.
- **Audit** (entity type `user`, entity the staff member's user id, no email or name in `changes`):
  - `staff.added` (exists) `{ roles }`;
  - `staff.roles_changed` `{ added, removed }`;
  - `staff.deactivated` `{ revokedSessions, returnedClaims }`;
  - `staff.reactivated` `{ roles }`.
- **Claim note on return:** `claim_events` `{ type: "note", visibility: "internal", note: "Returned to the queue: {displayName} was deactivated", actorUserId: admin }`, and the claim's `version + 1`.
- **Last admin:** active (`deactivated_at is null`) staff with role `admin` **and** `users.two_factor_enabled = true`. A change that would leave zero is refused.

**Copy, verbatim** (the frames may override):
- **Nav:** "Staff". **Title:** "Staff". **Tabs:** "Active", "Deactivated", each with its count. **Button:** "Add staff". **Row:** "{code} · {email}", "Started {d MMM yyyy}", " · Deactivated {d MMM yyyy}", badges "Admin", "Claims handler", "You", "Deactivated". Row buttons "Change roles", "Deactivate", "Reactivate".
- **Empty:** "No deactivated staff." (Active is never empty: the viewer is on it.)
- **Add staff:** title "Add staff"; text "They need a Kerb account with a confirmed email. They'll set up two-factor the first time they open a staff page."; labels "Email", "Display name" (help "Customers see this, e.g. Sam from Kerb claims."), "Roles"; checkboxes "Claims handler" ("Works on claims and referrals") and "Admin" ("Manages reviews, staff and the audit log"); "Cancel", "Add staff".
- **Add refusals (on the field):**
  - email: "No account uses that email. They need to sign up first." · "That account hasn't confirmed its email yet." · "That account is being closed." · "They're already staff." · "They're deactivated staff. Reactivate them instead."
  - display name: "Enter a display name." · "Use 40 characters or fewer."
  - roles: "Choose at least one role."
  - form: "No staff codes left."
- **Toast:** "{Name} added as {Role labels joined by " and "} ({code})".
- **Change roles:** title "Change {Name}'s roles", "Cancel", "Save roles"; own row's Admin box disabled with "You can't remove your own admin access."; refusal alert "Kerb needs at least one active admin."
- **Deactivate:** "Deactivate {Name}?", "They're signed out now and can't open staff pages." plus, when n > 0, " {First name} has {n} open claim(s). They go back to the queue."; "Cancel", "Deactivate".
- **Reactivate:** "Reactivate {Name}?", "They get back their roles: {Role labels}. Their claims stay in the queue."; "Cancel", "Reactivate".
- `STAFF_CHANGED = "This person changed while you were looking. Reload to see them."`, with "Reload".
- `NOT_FRESH = "Confirm it's you to continue."` (the same text as `AuthzError`'s `SESSION_NOT_FRESH`).
- **No access:** "You don’t have access to staff."

## Review Focus

1. **Two admins demote each other at the same moment.** Exactly one wins, and one active admin remains. Task 2 tests it with two concurrent `staffChangeRoles` calls on separate connections.
2. **An admin added but not yet on 2FA.** They don't count toward the last admin, so the old admin can't step down until the new one has set up 2FA. Task 2 tests deactivation refused with one other admin whose `twoFactorEnabled` is false.
3. **Email typed with capitals or spaces.** " Sam.Patel@Kerb.example " finds the account. Task 2 tests it.
4. **A retry after "Confirm it's you".** The first write is refused as not fresh and writes nothing; the same key, sent after the code, succeeds once. Task 2 tests the server side; Task 3 tests the dialog retry.
5. **The deactivated person's open page.** Their next request is refused, and their claims show unassigned with a bumped `version`. Task 2 asserts the next actor is a plain user and the versions; Task 4's E2E asserts their sessions are gone.

---

### Task 1: Staff reads, audit actions and the console nav

**Files:**
- Create: `src/server/data/staff-admin.ts`, `src/server/data/staff-admin.int.test.ts`
- Modify:
  - `src/server/audit/actions.ts` (`staff.roles_changed`, `staff.deactivated`, `staff.reactivated`, entity type `user`)
  - `src/features/staff/types.ts` (the types below; `nav.staff`)
  - `src/server/data/review-moderation.ts` (`getStaffConsole` fills `nav.staff`)
  - `src/server/data/index.ts` (export)
  - `src/server/data/permissions.int.test.ts` (rows for both reads)
  - `src/features/staff/StaffConsole.tsx`, `console.fixtures.ts`, `staff-console.browser.test.tsx` (the "Staff" nav item)

**Interfaces:**
- Produces (types in `#/features/staff/types`):
  - `type StaffTool = "reviews" | "staff"`.
  - `StaffConsoleData.nav: { reviews: { pending: number } | null; staff: Record<string, never> | null }`.
  - `interface StaffMember { userId: string; displayName: string; staffCode: string; email: string; roles: StaffRole[]; startedAt: Date; deactivatedAt: Date | null; isYou: boolean }`.
  - `interface StaffListing { members: StaffMember[]; counts: { active: number; deactivated: number } }`.
  - `ROLE_LABELS: Record<StaffRole, string>` (moved here from `review-moderation.ts`, which imports it).
- Produces (data layer):
  - `staffListMembers({ status: "active" | "deactivated" }) → StaffListing` (access `staff.manage`), sorted by `display_name`, then `staff_code`.
  - `staffOpenClaimCount({ userId }) → { count: number }` (access `staff.manage`): claims with that handler in `OPEN_CLAIM_STATUSES`.

- [ ] **Step 1: Write failing tests.**
  - `staff-admin.int.test.ts` (with `buildWorld()` and `makeStaff`): `lists active staff sorted by name with email, roles, dates and isYou for the viewer`; `lists deactivated staff on their own tab, with both counts`; `open claim count counts received, assessing and approved only` (one claim in each of the six statuses).
  - `permissions.int.test.ts`: rows `{ read: data.staffListMembers, input: () => ({ status: "active" }), owner: null }` and `{ read: data.staffOpenClaimCount, input: (w) => ({ userId: w.staff.handler.userId }), owner: null }` (use whatever the world names the handler).
  - `review-moderation.int.test.ts`: `getStaffConsole gives nav.staff {} to an admin and null to a claims handler`.
  - `staff-console.browser.test.tsx`: `shows "Staff" under "Reviews" when nav.staff is set, aria-current when current is "staff"`; `no Staff link when nav.staff is null`.
- [ ] **Step 2: Run** `vp test run src/server/data/staff-admin.int.test.ts src/server/data/permissions.int.test.ts src/features/staff/staff-console.browser.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the reads (one query joining `staff_members`, `users` for email, and an aggregated `staff_roles`; counts in a second grouped query), the audit actions, `nav.staff`, and the nav item linking to `/admin/users` with the frames' people icon.
- [ ] **Step 4: Run** the same tests and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** the plan first, `docs(plan): 6.8b implementation plan`. Then this task: `feat(staff): staff list and open-claim reads for admins, staff audit actions, and Staff in the console nav`.

### Task 2: The four staff writes and their guards

**Files:**
- Modify: `src/server/data/staff-admin.ts`, `src/server/data/staff-admin.int.test.ts`, `src/features/staff/types.ts` (`STAFF_CHANGED`, `NOT_FRESH`, input types)

**Interfaces:**
- Consumes: `audit`; `requirePermission`, `requireFresh`; `getAccountState` (`#/server/data/account`); `OPEN_CLAIM_STATUSES`; `sessions`, `claims`, `claimEvents`, `staffMembers`, `staffRoles`, `users`.
- Produces:
  - `STAFF_LOCK_KEY = 1801810547` ("kers"), exported; every write's first statement inside the transaction is `select pg_advisory_xact_lock(STAFF_LOCK_KEY)`.
  - `staffAddMember({ email, displayName, roles }) → WriteResult<{ userId: string; staffCode: string; displayName: string; roles: StaffRole[] }>`.
  - `staffChangeRoles({ userId, seenRoles, roles }) → WriteResult<{ userId: string; roles: StaffRole[] }>`.
  - `staffDeactivate({ userId }) → WriteResult<{ userId: string; revokedSessions: number; returnedClaims: number }>`.
  - `staffReactivate({ userId }) → WriteResult<{ userId: string; roles: StaffRole[] }>`.
  - `roles` and `seenRoles`: `z.array(z.enum(staffRoles)).min(1)`, de-duplicated. `userId`: `z.string().min(1)`.
  - All four: `before: (actor) => { requirePermission(actor, "staff.manage"); return fresh ? null : { code: "VALIDATION", message: NOT_FRESH, fields: {} } }`, using `requireFresh` inside a try.

- [ ] **Step 1: Write failing integration tests** in `staff-admin.int.test.ts` (the admin actor with `twoFactor.verifiedAt = now` unless a test says otherwise):
  - **Add:** `adds a verified account as claims handler with the next code and one staff.added row with the actor and {roles}`; `finds the email ignoring case and spaces`; each refusal with its exact field message (unknown, unverified, a requested closure, a closed account, active staff, deactivated staff); `a blank or 41-character display name is refused`; `no roles is refused`; `with H-999 taken, "No staff codes left."`.
  - **Change roles:** `adds and removes roles, writes staff.roles_changed {added, removed}, and the removal is in deleted_rows`; `seenRoles not matching gives STAFF_CHANGED and writes nothing`; `refused on a deactivated member (STAFF_CHANGED)`; `an admin removing their own admin role is refused with "You can't remove your own admin access."`.
  - **Deactivate:** `sets deactivated_at, deletes every session, unassigns only open claims with version + 1 and one internal note each, and writes staff.deactivated {revokedSessions, returnedClaims}`; `declined, settled and draft claims keep their handler`; `the member's next actor is a plain user (staff null)`; `already deactivated gives STAFF_CHANGED`; `an admin can't deactivate themselves`.
  - **Reactivate:** `clears deactivated_at, keeps roles and code, writes staff.reactivated {roles}, and reassigns no claims`; `already active gives STAFF_CHANGED`.
  - **Last admin:** `deactivating or demoting the only admin with 2FA is refused with "Kerb needs at least one active admin."`, including when another admin exists with `twoFactorEnabled` false; `two admins demoting each other at once: exactly one succeeds` (`Promise.all` of two calls; assert one ok, one refused, one admin left).
  - **Fresh:** `a session whose code is over 2 hours old gets NOT_FRESH and writes nothing; the same key after refreshing verifiedAt succeeds, and a third call replays it with one audit row`.
  - **Access:** `a customer and a claims handler are refused all four writes`.
  - **Idempotency:** `the add's stored request hash contains no plain email`.
- [ ] **Step 2: Run** `vp test run src/server/data/staff-admin.int.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the writes.**
  - Each write: lock, then read the target `staff_members` row `for update`, then check the starting state (`deactivated_at` null for roles and deactivate, set for reactivate; roles equal to `seenRoles` as sets) or return `rejected(STAFF_CHANGED)`.
  - Self and last-admin checks come after the state check, counting with the Values' rule inside the lock.
  - Add: normalise the email (`trim().toLowerCase()`), look up the user, refuse per the spec (closure via `getAccountState`), then insert under a savepoint; a unique violation on `staff_members_staff_code_unique` retries once with a fresh `max + 1`.
  - Deactivate: one `update claims … returning id` for the returned claims, then insert their notes in one statement.
  - Field-level refusals use `rejected(message, { email | displayName | roles: message })`; `STAFF_CHANGED`, the self guard and the last-admin guard have no field.
- [ ] **Step 4: Run** `vp test run src/server/data` and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(staff): add staff, change roles, deactivate and reactivate, with a fresh-session check, a last-admin guard and audit`.
- [ ] **Step 6: Checkpoint review 1** (Sonnet, one agent): the writes against spec decisions 3–8 and Review Focus 1–5, the lock order (staff lock before `audit()`'s lock), and that every refusal writes nothing. Fix Critical and Important findings, and list the minors for the PR.

### Task 3: Server functions, the /admin/users route and the staff page

**Files:**
- Modify: `src/features/staff/server.ts`, `src/routeTree.gen.ts` (generated, plus `Register`)
- Create:
  - `src/routes/_staff/admin/users.tsx`
  - `src/features/staff/users/StaffList.tsx`, `AddStaffDialog.tsx`, `RolesDialog.tsx`, `ConfirmStaffDialog.tsx`, `NoStaffAccess.tsx`, `staff-users.css`
  - `src/features/staff/users/staff-users.browser.test.tsx`, `staff-users.fixtures.ts`

**Interfaces:**
- Consumes: Tasks 1–2; `ConfirmDialog` (`#/features/auth/two-factor/ConfirmDialog`); `useIdempotencyKey`, `writeOutcome` (`#/lib/writes`); `Dialog`, `Checkbox`, `Input`, `Field`, `Badge`, `Alert`, `useToast`.
- Produces:
  - Server functions: `staffListMembersFn({ data: { status } })`, `staffOpenClaimCountFn({ data: { userId } })` (GET, `orNotFound`), and `staffAddMemberFn`, `staffChangeRolesFn`, `staffDeactivateFn`, `staffReactivateFn` (POST, `{ input, idempotencyKey }`), all `private, no-store`.
  - `<StaffList status listing actions={{ add, changeRoles, deactivate, reactivate, openClaimCount }} onChanged={() => void} />`, where each write action has the server function's signature and `onChanged` is `router.invalidate()`.
  - Route: `validateSearch` `{ status: "active" | "deactivated" }` (default and fallback `active`); loader `{ listing }` or `{ noAccess: true }` when `console.nav.staff` is null; title `Staff · Kerb ops`; renders inside `StaffConsole` with `current="staff"`.

- [ ] **Step 1: Write failing browser tests** with the actions mocked:
  - `tabs are links with counts; the current one is aria-current`.
  - `a row shows name, "H-002 · priya.shah@kerb.example", "Started 14 Oct 2026" and role badges; Deactivated rows add " · Deactivated 1 Dec 2026" and only Reactivate`.
  - `your own row shows "You" and no Deactivate`.
  - `Add staff validates locally (no roles), sends trimmed values, shows a field error from the server on the right field, and on success closes, toasts "Sam Patel added as Claims handler (H-004)" and calls onChanged`.
  - `Change roles pre-ticks the roles, disables your own Admin box with its help line, sends seenRoles, and shows "Kerb needs at least one active admin." in the dialog when refused`.
  - `Deactivate loads the open-claim count and shows the claims sentence only when it's above 0; confirming calls deactivate and onChanged`.
  - `Reactivate lists the roles in its text`.
  - `STAFF_CHANGED shows the alert above the list with Reload, which calls onChanged`.
  - `NOT_FRESH opens ConfirmDialog; after it confirms, the same write is sent again with the same key`.
  - `every dialog takes focus, closes on Escape and returns focus to its button`.
  - `"No deactivated staff." on an empty Deactivated tab` and `NoStaffAccess shows "You don’t have access to staff."`.
- [ ] **Step 2: Run** `vp test run src/features/staff/users`. Expected: FAIL.
- [ ] **Step 3: Build the components to the frames.** Rows become cards under 768px. A dialog's key rotates after a definite answer (success, `STAFF_CHANGED` or a guard refusal), never after `NOT_FRESH` or a network failure.
- [ ] **Step 4: Add the server functions and the route**, then `tsr generate` and re-append `Register`.
- [ ] **Step 5: Run** `vp test --project "component (chromium)"` and `vp check`. Expected: PASS, all files together.
- [ ] **Step 6: Commit** `feat(staff): the Staff page with Active and Deactivated tabs, add staff, change roles, deactivate and reactivate dialogs, and Confirm it's you`.
- [ ] **Step 7: Checkpoint review 2** (Sonnet, one agent) on Task 3: copy against the frames, focus and Escape in the dialogs (including `ConfirmDialog` over another dialog), the shared-component rule, and key rotation. Fix Critical and Important findings.

### Task 4: E2E, axe, plan edits and the PR

**Files:**
- Create: `e2e/staff-admin.spec.ts`
- Modify:
  - `e2e/db.ts` (`sessionCount`)
  - the spec (Status, Notes from the build)
  - `plan/phases/06-account-claims/phase.md` (6.8b row done, without "and referrals"; 6.8c row adds a "View activity" link on each staff row; 6.10 row notes a possible page per handler; 6.11 row notes joining `staffDeactivate` if referrals get an assignee)
  - `plan/build-plan.md` (6.8b box)

- [ ] **Step 1: Write `staff-admin.spec.ts`** (the [Staff E2E recipe](../../../e2e/review-moderation.spec.ts): fresh account, `makeStaffAdmin`, 2FA through the staff set-up, `deactivateStaff` at the end):
  - Second context: register a fresh account and confirm its email (`confirmEmailInDatabase`), signed in.
  - Admin: open `/admin/users`, run axe at 390, 768 and 1440 on the list; Add staff with the second email as Claims handler; see the toast and the new row. axe on the open Add staff dialog.
  - Admin: Change roles to add Admin; the row shows both badges.
  - Admin: Deactivate it; axe on the dialog; the row moves to Deactivated.
  - The second account's sessions are gone: a new `e2e/db.ts` helper `sessionCount(email)` (guarded by `OWN_EMAIL`) returns 0. Don't assert on the second context's page: Better Auth's 5-minute cookie cache can keep the customer shell looking signed in (spec decision 5).
  - Admin: Reactivate it; the row is back on Active.
  - Clean up with `deactivateStaff` for both accounts.
- [ ] **Step 2: Run the spec locally** against your own `vp dev` on a free port. Expected: PASS, axe clean.
- [ ] **Step 3: Run the whole suite in the background** (`vp test`), then `vp check` and `vp build` with `vp dev` stopped. Expected: PASS.
- [ ] **Step 4: Write the done-markers and notes:** spec Status done with the "E2E passed locally" date; Notes from the build with the checkpoint findings and deferred minors; the plan edits above.
- [ ] **Step 5: Commit** `test(staff): admin users E2E with add, roles, deactivate and reactivate, and axe; 6.8b marked done`.
- [ ] **Step 6: Final whole-branch review** (Sonnet, one agent), then fix what it finds.
- [ ] **Step 7: Push and open the PR** into `staging`, following `plan/git-workflow.md` and the PR template exactly.
  - Title: "feat: add staff, change their roles, and deactivate or reactivate them from the staff console, with sessions ended, open claims returned to the queue and every change audited".
  - The body says there is no migration, and that the preview check needs an admin (`auth:make-admin`) with 2FA and a second confirmed account to add.
  - It ends with the Opsed trailer and the Claude Code line.
