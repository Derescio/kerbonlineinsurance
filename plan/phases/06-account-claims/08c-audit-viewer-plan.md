# 6.8c Audit viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin reads the audit log at `/admin/audit` in the staff console, filtered by person (staff or a customer's exact email), action, record and date, pages through it, and presses "Verify chain" to check the chain and the daily anchors, each check audited. Each row on `/admin/users` gets "View activity".

**Architecture:**
- **Data layer:** `src/server/data/audit-viewer.ts` holds five `defineRead`s on `audit.read` (`auditList`, `auditStaffPeople`, `auditFindPerson`, `auditPersonLabel`, `auditLastCheck`) and a hand-written `auditVerify`. The verify walks the chain on `getDb().$client` outside any transaction (no 10 s statement timeout), then writes `audit.verified` in its own short `withTx`.
- **Console:** `StaffConsoleData.nav` gains `audit: {} | null`, and the nav shows "Audit log" after "Staff".
- **UI:** `src/features/staff/audit/` (`AuditLog`, `AuditFilters`, `PersonPicker`, `AuditRowItem`, `VerifyPanel`, `NoAuditAccess`) takes data and server calls as props, like 6.8b. Filters live in the URL (the route's `validateSearch`), so the components navigate rather than hold filter state.

**Tech Stack:** TanStack Start (file routes, server functions), Drizzle + Postgres, zod, Vitest (`vp test`: unit, integration, browser), Playwright + axe.

**Spec:** [08c-audit-viewer.md](08c-audit-viewer.md). **Brief:** [08c-figma-brief.md](08c-figma-brief.md). **Frames:** not drawn yet; Task 3 waits for them (see Global Constraints).

## Global Constraints

**Branch and commits:**
- Branch `slice/6.8c-audit-viewer`, from `staging` (made, not pushed). The spec, brief and this plan go in the first commit.
- Stage files by name, never a folder. Check `git status` before every commit: Damion edits `plan/` alongside.
- Every commit ends with both lines:
  `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

**Local running:**
- **No migration.** Nothing needs applying to `dev`.
- Don't run browser tests or `vp build` while `vp dev` is up. After `tsr generate`, re-append TanStack Start's `Register` block to `routeTree.gen.ts`.
- Before pushing, run the browser project together: `vp test --project "component (chromium)"`. The audit components import no server functions; the route passes them in.
- Before the E2E, check port 3000 and use your own server's port.

**Figma:** Tasks 1 and 2 need no frames. Task 3 starts once Damion has drawn the brief's frames and given the node IDs; add them to the spec's Figma section and `plan/figma.md` first. Where a frame and this plan disagree on copy or layout, the frame wins; record the difference in the spec's "Notes from the build".

**Values (from the spec, verbatim):**
- **Permission:** every function needs `audit.read` (admin only; already in `permissions.ts`).
- **Page size:** 50, newest first, keyset on `audit_log.id`. `before` = rows with a smaller id, `after` = rows with a larger id. No totals.
- **Person filter:** `actor_user_id = :person OR (entity_type = 'user' AND entity_id = :person)`.
- **Action filter:** a value with a dot is one action (must be a key of `AUDIT_ACTIONS`); without a dot it's an area (the part before the dot of some key), matched as `action like 'area.%'`. Anything else is dropped.
- **Record filter:** `type` must be an entity type used in `AUDIT_ACTIONS` (plus `audit_log`); `id` is matched exactly and only with a `type`.
- **Dates:** `from`/`to` as `yyyy-mm-dd`, inclusive, Europe/London: `created_at >= (from::date)::timestamp at time zone 'Europe/London'` and `created_at < (to::date + 1)::timestamp at time zone 'Europe/London'`.
- **Email lookup:** `trim().toLowerCase()`, exact match on `users.email`; rate limited with `limit("audit.find_person:user:<actorId>", AUDIT_LOOKUP_RULE)`, `AUDIT_LOOKUP_RULE = { max: 30, windowSeconds: 3600 }` in `rate-limit-rules.ts`.
- **Actor kinds,** in this order: `actor_user_id` null → `system`; a `staff_members` row → `staff` ("{display name} ({code})"); no `users` row → `deleted`; an `account_closures` row with `closed_at` set → `closed`; else `customer`.
- **Role label** from `actor_role`: split on ",", each through `ROLE_LABELS`, `customer` → "Customer", joined with ", ", Admin first (as 6.8b); null → none.
- **New audit action:** `"audit.verified": { entityType: "audit_log", description: "An admin checked the audit log hadn't been tampered with" }`. Entity id: the last row checked (ok) or the failed row id (chain failure) or `"0"` (empty log or anchor failure). `changes`: `{ ok: true, rows, anchors }` or `{ ok: false, failedRowId, reason }` (anchor failure: `failedRowId` null and `reason` the anchor reason).
- **Hidden in the UI:** `ip_hash`, `prev_hash`, `hash`, `key_version`. No customer name or email anywhere in the list or chip.

**Copy, verbatim** (the frames may override):
- **Nav:** "Audit log". **Title:** "Audit log". **Route title:** `Audit log · Kerb ops`.
- **Filters:** "Person" ("Anyone"), "Action" ("All actions", groups by area with "All {area} actions"), "Record" ("Any type", field "Record id"), "From", "To". Customer lookup: "Customer by email", hint "Exact email address", button "Find", error "No account uses that email.". Rate-limited: "Too many lookups. Try again later.".
- **Chips:** "{Name} ({code})", "Customer account {first 8 of id}…", "Closed account …", "Deleted account …"; record "{Type label} · {first 8 of id}…"; "From {d MMM yyyy}", "To {d MMM yyyy}"; each with a remove button labelled "Remove filter".
- **Row:** time "4 Dec 2026, 14:02:31" (Europe/London), "#{id}", actor label, role label, description, action name, record "{Type label} {first 8}…"; expand button "Show details" / "Hide details". Details: each `changes` field as "{field} {value}" (an object with `from`/`to` as "{from} → {to}"; a field recorded by name only as "changed"), "Reason {reason}", "Request {requestId}".
- **Actor labels:** "Customer", "System", "Closed account", "Deleted account".
- **Paging:** "Newer", "Older", "Back to newest". **Empty:** "Nothing matches these filters." with "Clear filters".
- **Verify:** button "Verify chain" / "Checking…". Intact: "Chain intact. {rows} rows checked, {anchors} daily anchors match. Checked {d MMM yyyy}, {HH:mm}." plus, if any, " {n} anchor(s) from an earlier database set aside." Broken: "Chain broken at row #{id}: {reason}." with "Show row #{id}". Reasons: `hash_mismatch` "this row was changed after it was written"; `broken_link` "the row before it is missing or was changed"; `bad_genesis` "the first row was replaced"; `unknown_key_version` "it was signed with a key this server doesn't have". Anchor: "The newest rows were deleted or rolled back: the daily anchor of {d MMM yyyy} doesn't match." (`anchor_row_missing`, `anchor_hash_mismatch`); "A daily anchor couldn't be read." (`anchor_unreadable`).
- **Last check:** "Last checked {d MMM yyyy}, {HH:mm} by {Name}: intact" / ": broken". None yet: "Not checked yet".
- **No access:** "You don’t have access to the audit log." **Users page link:** "View activity".

## Review Focus

1. **Paging both ways with a filter.** Older then Newer returns exactly the first page again: no row skipped or repeated, and Newer is hidden on the newest page. Task 1 tests it on 120 rows with a person filter.
2. **A day edge in summer time.** A row at 23:30 UTC on 30 Jun is 1 Jul in the UK; `from=2026-07-01` includes it and `to=2026-06-30` excludes it. Task 1 tests it.
3. **A hand-edited URL.** `?action=nope`, `?type=claim` with no id, `?before=abc`, `?from=2026-13-40` each drop that value and show the page, never an error. Task 3 tests the route's `validateSearch`; Task 1 tests the read refuses nothing for an unknown area (dropped before the query).
4. **Verify on an altered or empty log.** An altered row gives the plain reason with its row id and is still audited; an empty log (fresh test database) gives "0 rows checked" without crashing. Task 2 tests both.
5. **The email typed with capitals or spaces, or a closed account's old email.** " Jane@Example.com " finds the account; a closed account's email doesn't (closing scrubs it), so the answer is "No account uses that email." Task 1 tests both.

---

### Task 1: Audit reads, the console nav and the new action

**Files:**
- Create: `src/server/data/audit-viewer.ts`, `src/server/data/audit-viewer.int.test.ts`
- Modify:
  - `src/server/audit/actions.ts` (`audit.verified`) and its snapshot
  - `src/server/data/rate-limit-rules.ts` (`AUDIT_LOOKUP_RULE`)
  - `src/features/staff/types.ts` (the types below; `nav.audit`)
  - `src/server/data/review-moderation.ts` (`getStaffConsole` fills `nav.audit`)
  - `src/server/data/index.ts` (export), `src/server/data/permissions.int.test.ts` (a row per read)
  - `src/features/staff/StaffConsole.tsx`, `console.fixtures.ts`, `staff-console.browser.test.tsx` (the "Audit log" nav item)

**Interfaces:**
- Produces (types in `#/features/staff/types`):
  - `StaffTool` gains `"audit"`; `StaffConsoleData.nav.audit: Record<string, never> | null`.
  - `interface AuditFilters { person?: string; action?: string; type?: string; id?: string; from?: string; to?: string }`.
  - `type AuditActorKind = "staff" | "customer" | "system" | "closed" | "deleted"`.
  - `interface AuditRow { id: number; createdAt: Date; actor: { kind: AuditActorKind; userId: string | null; label: string }; roleLabel: string | null; action: string; description: string; entityType: string; entityId: string; changes: Record<string, unknown> | null; reason: string | null; requestId: string | null }`.
  - `interface AuditPage { rows: AuditRow[]; newer: number | null; older: number | null }` (`newer` is the `after` cursor, `older` the `before` cursor; null at that end).
  - `interface AuditPerson { userId: string; kind: AuditActorKind; label: string; deactivated: boolean }`.
  - `interface AuditLastCheck { at: Date; byLabel: string; ok: boolean }`.
  - `AUDIT_AREAS`, `AUDIT_ENTITY_TYPES`: derived lists for the filter selects, exported from a server-free module (`src/features/staff/audit/catalog.ts`, which imports only `#/server/audit/actions`, a plain-data file).
- Produces (data layer, all `audit.read`):
  - `auditList({ filters: AuditFilters, before?: number, after?: number }) → AuditPage`.
  - `auditStaffPeople({}) → AuditPerson[]` (every staff member, sorted by name, `deactivated` set).
  - `auditFindPerson({ email }) → { userId: string } | { error: "not_found" }` (rate limited).
  - `auditPersonLabel({ userId }) → AuditPerson` (the chip; an id with no user gives kind `deleted`).
  - `auditLastCheck({}) → AuditLastCheck | null`.

- [ ] **Step 1: Write failing tests.**
  - `audit-viewer.int.test.ts` (write rows with `audit()` from a test world with an admin, a handler, a customer, a closed customer and a deleted user id):
    - `lists newest first, 50 a page, with an older cursor and no newer cursor on the first page`;
    - `older then newer returns the first page exactly` (120 rows, with a person filter);
    - `person matches rows they did and rows about their account, not rows about their claims`;
    - `action filters one action and a whole area`; `record filters type alone and type with id`;
    - `from and to are UK days, inclusive` (a row at `2026-06-30T23:30Z` is in `from=2026-07-01`, not in `to=2026-06-30`);
    - `actors resolve to staff "{name} ({code})", Customer, System, Closed account, Deleted account`; `role labels read "Admin, Claims handler"`;
    - `description comes from AUDIT_ACTIONS`;
    - `auditFindPerson matches " Jane@Example.com " and refuses an unknown or closed account's email`; `the 31st lookup in an hour is rate limited`;
    - `auditStaffPeople lists active and deactivated staff`; `auditPersonLabel labels a deleted id`; `auditLastCheck returns the newest audit.verified row, or null`.
  - `permissions.int.test.ts`: one row per read (`owner: null`).
  - `review-moderation.int.test.ts`: `getStaffConsole gives nav.audit {} to an admin and null to a claims handler`.
  - `staff-console.browser.test.tsx`: `shows "Audit log" after "Staff" when nav.audit is set, aria-current when current is "audit"`; `no Audit log link when nav.audit is null`.
- [ ] **Step 2: Run** `vp test run src/server/data/audit-viewer.int.test.ts src/server/data/permissions.int.test.ts src/features/staff/staff-console.browser.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `auditList`: drop invalid filter values first (per Values), then one query: `audit_log` left join `staff_members` on the actor, left join `users` on the actor, left join closed `account_closures` on the actor; fetch 51 rows (`id < before` desc, or `id > after` asc then reversed), and set `newer`/`older` from the extra row and from whether a cursor was given (check with an `exists` for the side you came from).
  - The nav item links to `/admin/audit` with an existing list or history icon (the frame's, once drawn).
  - Add `audit.verified` now (Task 2 writes it), and update the actions snapshot.
- [ ] **Step 4: Run** the same tests and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** the docs first: `docs(plan): 6.8c spec, Figma brief and implementation plan`. Then this task: `feat(audit): audit log reads for admins with person, action, record and date filters, and Audit log in the console nav`.
- [ ] **Step 6: Checkpoint review 1** (Sonnet, one agent): the query against spec decisions 2–7 and Review Focus 1, 2 and 5; no customer name or email leaves the data layer; the indexes are used (run `explain` for a person filter and an action filter on the test database). Fix Critical and Important findings, and list the minors for the PR.

### Task 2: Verify chain

**Files:**
- Modify: `src/server/data/audit-viewer.ts`, `src/server/data/audit-viewer.int.test.ts`, `src/features/staff/types.ts`

**Interfaces:**
- Consumes: `verifyAuditChain` (`#/server/audit/verify`), `verifyAgainstAnchors` (`#/server/audit/anchor`), `getAuditEnv`, `getObjectStore`, `audit`, `withTx`, `getDb`, `requirePermission`.
- Produces:
  - `type VerifyOutcome = { ok: true; rows: number; anchors: number; otherChains: number; checkedAt: Date } | { ok: false; kind: "chain"; rowId: number; reason: "bad_genesis" | "broken_link" | "unknown_key_version" | "hash_mismatch"; checkedAt: Date } | { ok: false; kind: "anchor"; anchorDay: string | null; reason: "anchor_unreadable" | "anchor_row_missing" | "anchor_hash_mismatch"; checkedAt: Date }` (`anchorDay` is `yyyy-mm-dd` from the key `audit-anchors/yyyy-mm-dd.json`).
  - `auditVerify(actor: Actor | null, deps?: { store?: Pick<ObjectStore, "list" | "getText"> }) → Promise<VerifyOutcome>`: `requirePermission(actor, "audit.read")`; the chain, then the anchors only if the chain is intact; then `withTx(db, (tx) => audit(tx, { actor, action: "audit.verified", entityId, changes }))`. No idempotency key.

- [ ] **Step 1: Write failing tests** (with an in-memory store holding anchors, as `anchor.int.test.ts` does):
  - `an intact chain gives ok with rows and anchors, and writes one audit.verified row with {ok, rows, anchors}`;
  - `an altered row (owner connection, triggers off) gives hash_mismatch at that row and is still audited with {ok: false, failedRowId, reason}`;
  - `an anchor whose row is gone gives an anchor failure with its day`;
  - `anchors of another chain are counted in otherChains`;
  - `an empty log gives ok with 0 rows`;
  - `a customer and a claims handler are refused`.
- [ ] **Step 2: Run** `vp test run src/server/data/audit-viewer.int.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `auditVerify`** as in Interfaces.
- [ ] **Step 4: Run** `vp test run src/server/data src/server/audit` and `vp check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audit): Verify chain for admins, checking the hash chain and the daily anchors, with every check audited`.

### Task 3: Server functions, the /admin/audit route, the page and View activity

**Starts when the frames are in** (Global Constraints).

**Files:**
- Modify: `src/features/staff/server.ts`, `src/features/staff/users/StaffList.tsx` (+ its browser test), `src/routeTree.gen.ts` (generated, plus `Register`)
- Create:
  - `src/routes/_staff/admin/audit.tsx`
  - `src/features/staff/audit/AuditLog.tsx`, `AuditFilters.tsx`, `PersonPicker.tsx`, `AuditRowItem.tsx`, `VerifyPanel.tsx`, `NoAuditAccess.tsx`, `catalog.ts`, `format.ts`, `audit.css`
  - `src/features/staff/audit/audit.browser.test.tsx`, `audit.fixtures.ts`, `format.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2; `Badge`, `Alert`, `Input`, `Field`, `Select` (or the existing select pattern), `Button`.
- Produces:
  - Server functions: `auditListFn`, `auditStaffPeopleFn`, `auditPersonLabelFn`, `auditLastCheckFn` (GET, `orNotFound`), `auditFindPersonFn` (POST: the email stays out of the URL) and `auditVerifyFn` (POST), all `private, no-store`.
  - `interface AuditActions { findPerson(email: string): Promise<{ userId: string } | { error: "not_found" | "rate_limited" }>; verify(): Promise<VerifyOutcome> }`.
  - `format.ts`: `formatAuditTime(d: Date): string` ("4 Dec 2026, 14:02:31", Europe/London), `describeChange(field: string, value: unknown): string`, `verifyMessage(o: VerifyOutcome): string`.
  - Route: `validateSearch` with `.catch(undefined)` on each of `person`, `action`, `type`, `id`, `from`, `to`, `before`, `after` (numbers for the cursors, `yyyy-mm-dd` for dates); loader `{ noAccess: true }` when `nav.audit` is null, else `{ page, people, personLabel?, lastCheck }`; title `Audit log · Kerb ops`; inside `StaffConsole` with `current="audit"`.
  - `<AuditLog search page people personLabel lastCheck actions onNavigate={(search) => void} onChanged={() => void} />`; changing a filter calls `onNavigate` with the new search and no cursor.
  - `StaffList` rows gain a "View activity" link to `/admin/audit?person={userId}` on both tabs.

- [ ] **Step 1: Write failing tests.**
  - `format.test.ts`: the time in summer and winter; `describeChange` for a value, a `{from, to}` pair and a name-only field; `verifyMessage` for every reason with the exact copy.
  - `audit.browser.test.tsx` (actions mocked):
    - `rows show time, #id, actor, role, description, action name and short record`; `Show details lists changes, reason and request`;
    - `the actor link and the record link navigate with that filter set and no cursor`;
    - `Person: picking staff navigates with person; Find sends the email and navigates with the returned id only; not_found and rate_limited show their messages on the field`;
    - `Action select groups by area; picking an area navigates with action=<area>`;
    - `chips show and remove each filter`; `Newer and Older hide at the ends; Back to newest clears the cursor`;
    - `empty page shows "Nothing matches these filters." and Clear filters`;
    - `Verify shows Checking…, then the intact message; a broken result shows the reason and Show row #842 navigates with before=843`; `the last-check line`;
    - `NoAuditAccess shows "You don’t have access to the audit log."`.
  - `staff-users.browser.test.tsx`: `each row has View activity linking to /admin/audit?person=<id>`.
- [ ] **Step 2: Run** `vp test run src/features/staff`. Expected: FAIL.
- [ ] **Step 3: Build the components to the frames.** Rows become cards under 768px; on mobile the filters fold behind "Filters ({n})".
- [ ] **Step 4: Add the server functions and the route**, then `tsr generate` and re-append `Register`. Route test: `a bad action, type without id, before=abc and from=2026-13-40 are each dropped`.
- [ ] **Step 5: Run** `vp test --project "component (chromium)"` and `vp check`. Expected: PASS, all files together.
- [ ] **Step 6: Commit** `feat(audit): the Audit log page with filters, paging, row details and Verify chain, and View activity on the staff page`.
- [ ] **Step 7: Checkpoint review 2** (Sonnet, one agent) on Task 3: copy against the frames, the email never in a URL or query string (check the network calls in the test), keyboard use of the person picker and row expand, and the shared-component rule. Fix Critical and Important findings.

### Task 4: E2E, axe, plan edits and the PR

**Files:**
- Create: `e2e/audit-viewer.spec.ts`
- Modify: the spec (Status, Notes from the build), `plan/phases/06-account-claims/phase.md` (6.8c row done), `plan/build-plan.md` (6.8c box), `plan/figma.md` (if not done in Task 3)

- [ ] **Step 1: Write `audit-viewer.spec.ts`** (the Staff E2E recipe: fresh account, `makeStaffAdmin`, 2FA through the staff set-up, `deactivateStaff` at the end):
  - Open `/admin/audit`; axe at 390, 768 and 1440.
  - Verify chain → "Chain intact" and the last-check line names the admin. axe on the result.
  - `/admin/users` → "View activity" on the admin's own row → the list shows that `audit.verified` row.
  - Filter by the action `audit.verified` and the record type → the same row; expand it; axe.
  - Clean up with `deactivateStaff`.
- [ ] **Step 2: Run the spec locally** against your own `vp dev` on a free port. Expected: PASS, axe clean. (On `dev` the chain is live and shared: a broken chain there is a real finding, not a test failure to work around. Stop and report it.)
- [ ] **Step 3: Run the whole suite in the background** (`vp test`), then `vp check` and `vp build` with `vp dev` stopped. Expected: PASS.
- [ ] **Step 4: Write the done-markers and notes:** spec Status done with the "E2E passed locally" date; Notes from the build with the checkpoint findings and deferred minors; the phase and build-plan rows.
- [ ] **Step 5: Commit** `test(audit): audit viewer E2E with View activity, filters and Verify chain, and axe; 6.8c marked done`.
- [ ] **Step 6: Final whole-branch review** (Sonnet, one agent), then fix what it finds.
- [ ] **Step 7: Push and open the PR** into `staging`, following `plan/git-workflow.md` and the PR template exactly.
  - Title: "feat: read the audit log from the staff console, filtered by person, action, record and date, with a Verify chain check of the hash chain and daily anchors".
  - The body says there is no migration, and that the preview check needs an admin with 2FA.
  - It ends with the Opsed trailer and the Claude Code line.
