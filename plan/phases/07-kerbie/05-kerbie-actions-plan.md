# 7.5 Kerbie actions: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kerbie proposes four car-policy changes (add a driver, remove a driver, change the address, add or remove add-ons) as server-checked confirm cards. A single tap applies the change once, and the same transaction updates a `kerbie_actions` row.

**Architecture:**
- **Propose.** The action tool runs the 6.3 engine's price body inside a transaction. That transaction also writes a `proposed` `kerbie_actions` row, and the tool returns a model DTO plus an `action` display part.
- **Confirm.** The card's Confirm or Cancel calls `confirmKerbieAction`, an idempotent `defineWrite`. It locks the action and runs the engine's confirm, abandon or send-for-review body in the same transaction.
- **Annual top-ups** finish on the policy page via `?kerbie=<actionId>`.

**Tech stack:**
- TanStack Start server functions
- Drizzle and Postgres (migration `0043`)
- Vercel AI SDK `tool()`
- zod
- React, with Vitest browser tests
- Playwright

**Spec:** [05-kerbie-actions.md](05-kerbie-actions.md). Decisions are cited as "D<n>".

## Global constraints

- **Branch and commits:**
  - Branch `slice/7.5-kerbie-actions` from `origin/staging`.
  - Stage files by name and never `git add` a folder. Never stage `plan/scope/`.
  - Every commit ends with:
    `Co-authored-by: Opsed Solutions [www.opsedsolutions.com] <damionwilson@opsedsolutions.com>`
    `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- **Formatting:** `vp check --fix` reformats `src/features/staff/users/staff-users.browser.test.tsx`. `git restore` it before staging.
- **Engine behaviour:** no new pricing or rules logic. The existing exports (`priceMyPolicyChange`, `confirmMyPolicyChange`, `sendMyChangeForReview`, `abandonMyPolicyChange`) keep their behaviour, and their existing tests pass unchanged.
- **Tools:**
  - The customer's tool list is sorted by name: `addDriver`, `changeAddons`, `changeAddress`, `getMyClaims`, `getMyDocuments`, `getMyPolicies`, `getReviewSummary`, `removeDriver`.
  - It's built from module-level constants, so it's byte-identical on every call.
  - No tool input key matches `/id|user|role|customer|reference/i`.
- **Copy:**
  - Every model-facing error follows the pattern "field: what's wrong. Next step."
  - Card copy is exactly the spec's D9 to D12 strings. UK English, no emoji, no exclamation marks.
- **Database:**
  - Never run `db:migrate` against dev. It's staging, and Damion runs it.
  - Integration tests use the Docker Postgres (`vp run db:test:up`).
- **Paid runs:** `kerbie:eval` and `kerbie:ttft` are paid. Ask Damion before running either.
- **Test runs:**
  - Don't run component tests or the build while a `vp dev` is up.
  - The full `vp test` takes about 6 minutes, so run it in the background.

## Review focus

The cases most likely to bite, each pinned by a test in the named task:

1. **Two quick taps on Confirm in one tab, and another in a second tab.** Exactly one change, then a replay, then `already_done`. Task 6.
2. **The customer walks away from a top-up.** The action shows `not_made`, never "already done". Task 6.
3. **A thrown error after the engine's confirm body.** The policy, `policy_changes` and the action all roll back. Task 6.
4. **The model passes another customer's policy number, or a home policy.** The field error, nothing written, no card. Task 5.
5. **A restored thread from yesterday.** Confirm gives `expired` and nothing changes. Task 6, plus Task 9 for the card.

---

### Task 1: Branch, `kerbie_actions` table and migration

**Files:**
- Modify: `src/server/db/schema/policies.ts`, adding `kerbieActions` after `policyChanges`
- Modify: `src/server/db/schema/values.ts`, adding `kerbieActionTools` and `kerbieActionStatuses`
- Create: `drizzle/0043_kerbie_actions.sql`, via `vp run db:generate`, then renamed if drizzle picks another tag
- Commit as is: `.impeccable/config.json` (already modified)

**Interfaces:**
- Produces:
  - `kerbieActions`, a table with:
    - `id`
    - `customerId`
    - `userId`
    - `policyId`
    - `tool`
    - `kind`
    - `changeId` (nullable, unique, FK `policy_changes.id` `onDelete: "restrict"`)
    - `request` (jsonb, nullable)
    - `status` (default `"proposed"`)
    - `failureReason`
    - `createdAt`
    - `decidedAt`
    - `updatedAt`
  - Check constraints for `tool`, `status` and `kind` (`policyChangeKinds`).
  - Index `kerbie_actions_customer_created_idx` on `(customer_id, created_at)`.
  - `export const kerbieActionTools = ["addDriver","changeAddons","changeAddress","removeDriver"] as const`
  - `export const kerbieActionStatuses = ["proposed","confirmed","cancelled","expired","refused","sent_for_review"] as const`
  - `customerId` gets the same FK and delete rule as `policyChanges.customerId`. If that has none, match it.
  - `userId` gets the same FK as `ai_usage.user_id`.

- [ ] **Step 1:** `git fetch origin && git switch -c slice/7.5-kerbie-actions origin/staging` (the modified `.impeccable/config.json` carries over). Commit it alone: `chore(design): ignore side-tab on kerbie.css for the review quotes' rule`.
- [ ] **Step 2:** Add the values and the table, with a comment above it: "What Kerbie offered and what the customer did with it (7.5, D13). Whether the change was applied is read from policy_changes through change_id, never copied. The unique index is on a new, empty table, so there is nothing to dedupe first."
- [ ] **Step 3:** Run `vp run db:generate`. Expected: one new file, `drizzle/0043_*.sql`, with the `CREATE TABLE`, the checks, the unique constraint and the index. Rename it to `0043_kerbie_actions.sql` and fix the tag in `drizzle/meta/_journal.json`.
- [ ] **Step 4:** Run `vp run db:test:up && vp run db:check`. Expected: no drift.
- [ ] **Step 5:** Commit `feat(kerbie): kerbie_actions table for each proposal Kerbie makes`.

### Task 2: The engine's bodies take a transaction

**Files:**
- Modify: `src/server/policy-changes/writes.ts`
- Test: the existing `src/server/policy-changes/*.int.test.ts` (unchanged, they must pass)
- Test: `src/server/policy-changes/in-tx.int.test.ts` (new)

**Interfaces:**
- Produces (exported from `writes.ts`):
  - `priceChangeIn(tx: Tx, actor: Actor, input: { reference: string; change: PolicyChangeRequest }, today: string): Promise<PriceChangeResult>`. This is the body of `price` today, from `myPolicyId` onwards, with no limit and no zod.
  - `confirmChangeIn(tx: Tx, actor: Actor, changeId: string, deps: { now: Date; stripe: StripeClient }): Promise<{ result: ConfirmChangeResult; emailJobId: number | null }>`
  - `sendForReviewIn(tx: Tx, actor: Actor, input: { reference: string; change: PolicyChangeRequest }, today: string): Promise<SendForReviewResult>`
  - `abandonChangeIn(tx: Tx, actor: Actor, changeId: string, stripe: StripeClient): Promise<void>`
- Each existing `defineWrite` keeps its options (limit, idempotency) and calls the matching `…In` function. The email job is still sent after commit.

- [ ] **Step 1:** Write `in-tx.int.test.ts`:
  - `priceChangeIn` inside a transaction that is then rolled back leaves no `policy_changes` row.
  - `confirmChangeIn` inside a transaction that throws after it returns leaves the policy's `version` and the change's `status: "priced"` unchanged.
  - Use the fixtures in `change.int.test.ts`.
- [ ] **Step 2:** Run `vp test src/server/policy-changes/in-tx.int.test.ts`. Expected: FAIL (not exported).
- [ ] **Step 3:** Extract the four bodies by moving code only, with no logic changes.
- [ ] **Step 4:** Run `vp test src/server/policy-changes`. Expected: all pass, including every existing file.
- [ ] **Step 5:** Commit `refactor(policy-changes): price, confirm, review and abandon bodies take a transaction`.

### Task 3: Request builders and matching (pure)

**Files:**
- Create: `src/server/kerbie/actions/requests.ts`
- Test: `src/server/kerbie/actions/requests.test.ts`

**Interfaces:**
- Consumes: `StoredPolicy` (`driverRelationships` keys are the named drivers; `driverNames` covers every driver), `PolicyChangeRequest`, and the `policyChangeSchema` error strings.
- Produces:
  - `type FieldErrors = Record<string, string>`
  - `matchDriver(stored: StoredCarPolicy, firstName: string, lastName: string): { driverId: string } | { error: "check_details"; fields: FieldErrors } | { error: "refused"; message: string }`. This implements D3's four outcomes, with exact copy: no match `"No named driver called <First Last>. The named drivers are <list or 'none'>. Ask which one they mean."`; two matches `"Two named drivers are called that. This change needs the policy page."`; the main driver `"The main driver can't be removed. Point to the policy page or contact us."`.
  - `matchOccupation(status: EmploymentStatus, text: string | undefined, list: readonly { key: string; label: string }[]): { key: string } | { fields: FieldErrors }`. This implements D4: a non-job status gives `STATUS_OCCUPATIONS[status]`; then an exact label match (case-insensitive, trimmed); then a single label that contains the text; with several, up to 5 labels in `"occupation: several jobs match: A, B, C. Ask which one."`; with none, `"occupation: no job matches <text>. Ask for their job in other words."`.
  - `addonsAfter(current: string[], add: string[], remove: string[]): string[]`. Sorted, with no duplicates.
  - `buildRequest(tool: KerbieActionTool, input: ActionInput, stored: StoredCarPolicy, occupations): { change: unknown } | { fields: FieldErrors } | { refused: string }`. This gives the raw object for `policyChangeSchema`. For `cover`, it keeps `stored.policy.coverLevel` and `voluntaryExcessPence`.
  - `fieldErrorsFrom(error: z.ZodError, tool: KerbieActionTool): FieldErrors`. It maps zod paths to the tool's input names (`driver.dateOfBirth` → `dateOfBirth`, `driver.noClaimsConfirmed` → `noClaimsOrConvictions`). Each message is the schema's own text plus a next step:
    - `noClaimsOrConvictions` → `"Kerb can't add a driver with recent claims or convictions online. Offer contact us."`
    - `dateOfBirth` with `namedUnder17` → `"Named drivers must be 17 or over. Ask the customer to check the date of birth."`
    - any other field → `<schema text> Ask the customer for it.`
  - `ActionInput`: the zod input type per tool, from Task 7's schemas. Define the four schemas here as `actionInputs: Record<KerbieActionTool, z.ZodObject>`, so the tests and Task 7 share them.

- [ ] **Step 1:** Write the tests:
  - `matchDriver`: case and spacing (`" alex  CARTER "` matches); no match lists the names; two matches; main only; a named driver sharing the main driver's name is removable.
  - `matchOccupation`: exact, contains-one, several (≤5 listed), none, `retired` ignores the text.
  - `addonsAfter`: add, remove, both, a duplicate.
  - `buildRequest` for `changeAddons`: keeps the level and the excess.
  - `fieldErrorsFrom`: an under-17 driver gives the `dateOfBirth` message above, and `noClaimsOrConvictions: false` gives its message.
  - Pin `today` to `"2026-12-16"`.
- [ ] **Step 2:** Run `vp test src/server/kerbie/actions/requests.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(kerbie): build and check action requests from what the customer said`.

### Task 4: Attempt counter

**Files:**
- Modify: `src/server/db/rate-limit.ts`
- Test: `src/server/db/rate-limit.int.test.ts` (extend it if it exists, otherwise create it)

**Interfaces:**
- Produces:
  - `countAttempt(key: string, windowSeconds: number): Promise<number>`. It never throws on a high count. It returns the sliding count after adding 1, from the same `rate_limits` upsert as `limit()`.
  - `clearAttempts(key: string): Promise<void>`. It deletes the key's rows.
- Constant in `src/server/kerbie/config.ts`: `KERBIE_ACTION_ATTEMPTS = { max: 3, windowSeconds: 1800 }`.

- [ ] **Step 1:** Test: three calls return 1, 2 and 3; `clearAttempts` resets the count to 1 on the next call; a different key is independent.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Implement, sharing the SQL with `limit()` through a private `bump()`.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(db): an attempt counter that counts without refusing`.

### Task 5: Propose (the action tool's server side)

**Files:**
- Create: `src/server/kerbie/actions/propose.ts`
- Create: `src/server/data/kerbie-action-rows.ts`, with `insertKerbieAction`, `lockMyKerbieAction` and `updateKerbieAction`. Add it to the exclusion list in `permissions.int.test.ts` with the comment "Kerbie's action rows, inside the propose and decide transactions (7.5)".
- Modify: `src/features/kerbie/display.ts`, adding the `action` kind and `KerbieActionTool`
- Test: `src/server/kerbie/actions/propose.int.test.ts`

**Interfaces:**
- Consumes: Task 2's `priceChangeIn`; Task 3's `buildRequest`, `fieldErrorsFrom` and `actionInputs`; Task 4's `countAttempt`, `clearAttempts` and `KERBIE_ACTION_ATTEMPTS`; `limit`, `rateLimitSubject` and `POLICY_CHANGE_PRICE_RULE`; `checkPostcodeExists`; `getActiveOccupations`.
- Produces:
  - In `display.ts`:
    - `KERBIE_TOOL_NAMES` gains the four action names, keeping sorted order.
    - `type KerbieActionTool`.
    - `ActionCard = { kind: "action"; actionId: string; tool: KerbieActionTool; state: "waiting" | "needs_payment" | "review"; title: string; lines: string[]; policyLine: string; priceLine: string | null; amountPence: number | null; reference: string }`, added to `KerbieDisplay`.
    - `ActionResult` (D15's union) and `ActionDecided = ActionResult & { at: number }`. The panel stores `decided?: ActionDecided` on the part's data.
  - In `propose.ts`, `proposeKerbieAction(actor: Actor, tool: KerbieActionTool, input: unknown, ctx: { headers: Headers }, deps?: { now?: Date }): Promise<ToolOutput>`. It runs these steps in order:
    1. Parse with `actionInputs[tool]`. On failure, return `fields`.
    2. Call `limit("policy.change_price:" + subject, POLICY_CHANGE_PRICE_RULE)`. On a `RateLimitError`, return `TOOL_UNAVAILABLE`.
    3. For `changeAddress` only, call `checkPostcodeExists`. `not_found` gives the field `postcode: ENTER_POSTCODE`, and `unavailable` gives `TOOL_UNAVAILABLE`.
    4. Open one `withTx`:
       1. Resolve the policy (D2).
       2. Load the stored policy.
       3. `buildRequest`.
       4. `policyChangeSchema(today).safeParse`.
       5. `priceChangeIn`.
       6. On `priced`, insert the action with `changeId`. On `review`, insert it with `request` and `changeId: null`.
    5. On `check_details` from steps 1, 3 or 4, call `countAttempt`. At a count of 3 or more, return `too_many_attempts` instead. On a proposal, call `clearAttempts`.
  - The policy resolution in step 4.1 (D2), with exact copy:
    - Customer's active car policies = `listMyPolicies` filtered to `product === "car"` and `status === "active"`, read inside the transaction with the same filter as `myPolicyId`.
    - `policyNumber` absent and exactly one policy: use it.
    - Otherwise: `policyNumber: "Their car policies are KRB-1, KRB-2. Ask which one."`, or `"They have no active car policy. Point to the account page."`.
    - A home policy: `{ error: "refused", message: "Kerbie can only change car policies. Point to the policy page." }`.
  - The model DTOs are exactly D5's table. `summary` comes from `summaryLine(tool, change, stored)`, for example `"Add Alex Carter as a named driver to KRB-482913"`. The display card's `lines` come from code. For `addDriver`, with dates formatted by the app's existing `longDay`:
    - `"<First Last>"`
    - `"Born <14 Mar 1996>"`
    - `"<relationship label>"`
    - `"<licence label> licence since <year>"`
    - `"<occupation label>"`
  - `state` is `needs_payment` when `settlement === "charge"`, otherwise `waiting`, and `review` for a review proposal.

- [ ] **Step 1:** Write the integration tests (real Postgres, fixture customer with one car policy, monthly):
  - A valid `addDriver` writes one `priced` `policy_changes` row and one `proposed` action linked to it. `policies.version` is unchanged, and the output has `model.proposed === true` and `display.kind === "action"`.
  - An under-17 driver gives `model.error === "check_details"` with `fields.dateOfBirth`, writes no rows and returns a null display. A corrected call then succeeds. A third failed call in a row gives `too_many_attempts`.
  - `policyNumber` cases: absent with one policy, two policies, another customer's (field error, no rows), a home policy (refused).
  - `removeDriver` for the main driver gives refused and no rows.
  - `changeAddons` adding `breakdown_uk` gives priced, with the level and excess unchanged in the stored request.
  - `changeAddress` with a mocked `checkPostcodeExists` returning `not_found` gives the field error, and `unavailable` gives `TOOL_UNAVAILABLE`.
  - An annual policy with a top-up gives `state: "needs_payment"` and `amountPence`.
  - A referred change (use 6.11b's fixture rule) gives a `review` card and an action with `request` set and `changeId` null.
  - The call counts towards `policy.change_price` (the row exists in `rate_limits`).
- [ ] **Step 2:** Run `vp test src/server/kerbie/actions/propose.int.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the row helpers and `proposeKerbieAction`.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(kerbie): action tools price a change and record the proposal in one transaction`.

### Task 6: `confirmKerbieAction`

**Files:**
- Create: `src/server/kerbie/actions/decide.ts`
- Create: `src/features/kerbie/server.ts` (`confirmKerbieActionFn`, the same middleware pattern as `src/features/policy-changes/server.ts`)
- Modify: `src/server/data/permissions.int.test.ts` (if writes are listed: the write row)
- Test: `src/server/kerbie/actions/decide.int.test.ts`

**Interfaces:**
- Consumes: Task 2's `confirmChangeIn`, `sendForReviewIn` and `abandonChangeIn`; Task 5's row helpers; `sendChangeEmail`; `audit`.
- Produces:
  - `confirmKerbieAction: DataWrite<ActionResult>` with input `z.object({ actionId: z.uuid(), decision: z.enum(["confirm","cancel"]) })` and `{ idempotent: { action: "kerbie.action_decide" } }`. It follows D14's steps 1 to 6 exactly:
    - Expiry: `todayIso(action.createdAt) < todayIso(now)`.
    - A `confirmed` action is resolved through `policy_changes.status`: `applied` gives `already_done`, `awaiting_payment` gives `awaiting_payment`, and `abandoned` gives `not_made`.
    - `done.outcomeLine` per tool:
      - `addDriver`: `"<First Last> added to your car policy"`
      - `removeDriver`: `"<First Last> removed from your car policy"`
      - `changeAddress`: `"Your address is now <line1>, <postcode>"`
      - `changeAddons`: `"Your add-ons are updated"`
    - `done.priceLine`: `"Your price is now £x a month."` or `"… a year."`, read from the policy after the change.
    - It writes the audit row `kerbie.action_decided` with `{ action_id, decision, result }`.
  - The `pay` result is `{ result: "pay"; clientSecret: string; changeId: string }`. The policy page needs `changeId` to abandon the change on close (Task 10). Add `changeId` to D15's union in `display.ts`.
  - `confirmKerbieActionFn` takes `{ input: { actionId, decision }, idempotencyKey }` and returns `WriteResult<ActionResult>`.
  - The function never reads the kill switch, the quota or the caps (D14).

- [ ] **Step 1:** Write the integration tests:
  - Confirm on a monthly driver add gives `done`. The action is `confirmed` with `decidedAt`, the policy's version has moved, and the driver row exists.
  - The same key again gives the identical result.
  - A new key gives `already_done`.
  - Cancel gives `cancelled`, the priced change is `abandoned`, and the policy is unchanged.
  - Another customer's `actionId` gives `NOT_FOUND`.
  - An action created yesterday (pinned `now`) gives `expired`, and its status is `expired`.
  - A price that moved (bump the policy's version in the fixture) gives `refused` with `priceLine`, and the status is `refused`.
  - An annual top-up gives `pay` with a `clientSecret` (Stripe mocked as in `settle.int.test.ts`). The action is `confirmed`, and the change is `awaiting_payment`. A second call gives `awaiting_payment`. After `abandonChangeIn`, a call gives `not_made`.
  - A review proposal: confirm gives `sent`, `changeId` is set to a `referred` row, and the status is `sent_for_review`.
  - An error thrown after `confirmChangeIn` (inject it via a deps hook) leaves the action `proposed`, the change `priced`, and the policy version unchanged.
  - The kill switch on: confirm still gives `done`.
- [ ] **Step 2:** Run `vp test src/server/kerbie/actions/decide.int.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `decide.ts` and the server function.
- [ ] **Step 4:** Run `vp test src/server/kerbie src/server/policy-changes src/server/data/permissions.int.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(kerbie): confirmKerbieAction applies the change and its action in one transaction`.
- [ ] **Step 6: Checkpoint review.** Dispatch one reviewer (`model: sonnet`) on Tasks 2 to 6's diff, for the single-use rule, the transaction boundaries, ownership, idempotency and the top-up states. Fix what's real, then commit `fix(kerbie): checkpoint review`.

### Task 7: Wire the tools into Kerbie

**Files:**
- Modify: `src/server/kerbie/tools/index.ts`, `src/server/kerbie/tools/sources.ts`, `src/server/kerbie/tools/fixtures.ts`, `src/server/kerbie/call.ts`, `src/server/kerbie/chat.ts`
- Modify: `src/server/kerbie/tools/__snapshots__/*` (updated on purpose)
- Test: `src/server/kerbie/tools/index.test.ts`, `tools.int.test.ts`, `display-parts.test.ts`

**Interfaces:**
- Consumes: Task 3's `actionInputs` and Task 5's `proposeKerbieAction`.
- Produces:
  - `KerbieSources.propose(actor: Actor, tool: KerbieActionTool, input: unknown, ctx: { headers: Headers }): Promise<ToolOutput>`. `dbSources.propose` lazy-imports `proposeKerbieAction`. The fixture version prices with the real schema (pinned day) and returns a priced card for valid input.
  - `toolsFor(actor, sources, ctx: { headers: Headers } = { headers: new Headers() })`.
  - `buildKerbieCall(actor, { sources, headers })`. The chat route passes `request.headers`.
  - The four `tool()` definitions use `guarded(name, …)` and `toModelOutput`, with these descriptions (fixed text):
    - `addDriver`: "Proposes adding a named driver to the customer's car policy. Needs every detail from the customer first. The customer confirms on a card; nothing changes until they do."
    - `removeDriver`: "Proposes removing a named driver from the customer's car policy, by their name. The customer confirms on a card; nothing changes until they do."
    - `changeAddress`: "Proposes changing the address on the customer's car policy, and where the car is parked overnight. The customer confirms on a card; nothing changes until they do."
    - `changeAddons`: "Proposes adding or removing breakdown cover (breakdown_uk) or motor legal protection (motor_legal) on the customer's car policy. The customer confirms on a card; nothing changes until they do."

- [ ] **Step 1:** Update the tests:
  - The customer's tool names equal the sorted list of eight, and the guest's equal `["getReviewSummary"]`.
  - The schema-key regex passes for all eight.
  - The serialized-list snapshot is updated.
  - The DTO allowlist snapshot includes each action's model DTO and card.
  - The largest action DTO's characters ÷ 4 stays under `TOOL_RESULT_TOKENS_MAX`.
  - In `display-parts.test.ts`: an `addDriver` output becomes a `data-kerbie` part with the card and no tool chunks.
  - In `tools.int.test.ts`: the mock model calling `addDriver` streams the card, and `ai_usage.tools` contains `addDriver`.
- [ ] **Step 2:** Run `vp test src/server/kerbie`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(kerbie): the four action tools join the customer's tool list`.

### Task 8: Prompt, greeting and suggestion

**Files:**
- Modify: `src/server/kerbie/prompt.ts`, `src/features/kerbie/Panel.tsx`
- Test: `src/server/kerbie/prompt.test.ts` (exists, or `config.test.ts`), `kerbie.browser.test.tsx`

**Interfaces:**
- In `WHO_CUSTOMER`, replace "You can't change anything for them yet: point them to the right account page." with "You can propose a few changes to their car policy (see Changes)."
- Add a `CHANGES` section after "Their account", with D16's five bullets as written, plus D18's list of details for `addDriver`.
- Greeting and suggestions as in D17. Check frame 5's layout: if five suggestions don't fit, "Add a driver to my car policy" replaces "What's my excess?".

- [ ] **Step 1:** Test:
  - `CUSTOMER_PROMPT` contains "Here's the change. Nothing's changed yet." and doesn't contain "can't change anything".
  - `GUEST_PROMPT` is unchanged (its hash snapshot is equal).
  - The prompt test for per-request data still passes.
  - The browser test: the signed-in greeting has "I'll always ask before changing anything." and the suggestion is present.
- [ ] **Step 2:** Run them. Expected: FAIL. Then implement them and run again. Expected: PASS.
- [ ] **Step 3:** Ask Damion before running `vp run kerbie:ttft -- --customer`. If the prefix is over 6,000 tokens, set `PREFIX_TOKENS_MAX.customer` to the measured figure × 1.1, rounded up to the next 100, and update the reservation test.
- [ ] **Step 4:** Commit `feat(kerbie): Kerbie proposes changes and always asks first`.

### Task 9: The confirm card

**Files:**
- Create: `src/features/kerbie/ConfirmCard.tsx`
- Modify: `src/features/kerbie/DisplayParts.tsx`, `src/features/kerbie/Panel.tsx` (passes `onDecided`), `src/features/kerbie/thread-store.ts` (`updateDisplayPart`), `src/features/kerbie/kerbie.css`
- Test: `src/features/kerbie/kerbie.browser.test.tsx`, `thread-store.test.ts`

**Interfaces:**
- Consumes: `ActionCard`, `ActionResult` and `ActionDecided` (Task 5), and `confirmKerbieActionFn` (Task 6).
- Produces:
  - `ConfirmCard({ card, decided, onDecided }: { card: ActionCard; decided?: ActionDecided; onDecided: (d: ActionDecided) => void })`. It's lazy-imported by `DisplayParts`.
  - `updateDisplayPart(storage, owner, partId, decided)` in `thread-store.ts`. It sets `data.decided` on the matching `data-kerbie` part and saves.
- Behaviour:
  - The card makes one idempotency key on mount, with `useRef(crypto.randomUUID())`.
  - Confirm sets a `busy` state synchronously before the call, which disables both buttons and shows a spinner with "Confirming…".
  - `needs_payment` renders **Continue to payment** as `<a href="/account/policies/<reference>?kerbie=<actionId>">` and makes no call.
  - States, copy and links follow D9 to D12. "Contact us" is the knowledge file's mailto.
  - The car tint uses the policy-page tint classes from 7.4.
  - Plain text only, with no Markdown.

- [ ] **Step 1:** Write the browser tests from fixture DTOs:
  - Each state renders its D9 copy (waiting, needs_payment, review, and the `decided` variants: done, already_done, awaiting_payment, not_made, cancelled, expired, refused with message, sent).
  - Two rapid clicks on Confirm call `confirmKerbieActionFn` once, with the same key.
  - The result shows and is passed to `onDecided`.
  - Continue to payment's `href` is as specified.
  - axe passes on each state.
  - In `thread-store.test.ts`: `updateDisplayPart` writes `decided`, and a reload keeps it.
- [ ] **Step 2:** Run `vp test src/features/kerbie`. Expected: FAIL.
- [ ] **Step 3:** Implement, using frames 21–30 for the layout (check the node ids in `plan/figma.md` around line 149).
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(kerbie): the confirm card, single-use, with every state from Figma`.

### Task 10: Top-up handoff on the policy page

**Files:**
- Modify: `src/routes/account_.policies_.$reference.tsx` (`validateSearch` gains `kerbie?: string`, a uuid or dropped)
- Create: `src/features/policy-changes/KerbieActionDialog.tsx`
- Modify: `src/features/account/PolicyDetailPage.tsx` (opens it when `kerbie` is set, then clears the parameter on close with `navigate({ search: … , replace: true })`)
- Test: `src/features/policy-changes/policy-changes.browser.test.tsx`

**Interfaces:**
- Consumes: `confirmKerbieActionFn`, `StripeCheckout`, `abandonMyPolicyChangeFn`, and the `ChangeDialog` copy.
- Behaviour:
  - On open, it calls `confirmKerbieActionFn({ input: { actionId, decision: "confirm" }, idempotencyKey })`, with the key made once per dialog.
  - `pay` shows `StripeCheckout`. Closing mid-payment calls `abandonMyPolicyChangeFn` with the change id. It comes from `pay.changeId` (Task 6).
  - `already_done`, `awaiting_payment`, `not_made`, `expired` and `refused` show their D9 line with a Close button.
  - `NOT_FOUND` closes silently and drops the parameter.

- [ ] **Step 1:** Write the browser tests, with Stripe mocked as the file already does:
  - `?kerbie=` with `pay` shows the Stripe form.
  - Close calls abandon.
  - `already_done` shows "This change has already been made."
  - A not-found closes, with no dialog.
- [ ] **Step 2:** Run `vp test src/features/policy-changes`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(policy-changes): finish a Kerbie change's top-up on the policy page`.

### Task 11: The mock model's add-a-driver path, and E2E

**Files:**
- Modify: `src/server/kerbie/mock-model.ts`, `mock-model.test.ts`
- Modify: `e2e/kerbie.spec.ts`, and `e2e/db.ts` if a new email prefix is needed (reuse `kerbie`)

**Interfaces:**
- Add `MOCK_ACTION_REPLY = "Here's the change. Nothing's changed yet."`.
- `wantsDriver(options)`: `addDriver` is on offer, no tool message yet, and the last user text matches `/add .*driver/i`. It emits a `tool-call` for `addDriver` with the input `{"firstName":"Alex","lastName":"Carter","dateOfBirth":"1996-03-14","relationship":"partner","employmentStatus":"employed","occupation":"Nurse","licenceType":"full_uk","licenceDate":"2015-06-01","noClaimsOrConvictions":true}`. After the tool result, it replies `MOCK_ACTION_REPLY`.
  - Check that "Nurse" is a label in `getActiveOccupations()` on the test database. If not, use an exact label that is.

- [ ] **Step 1:** Unit test: "Add a driver to my car policy" with the tool on offer makes the scripted call, and without the tool on offer gives `MOCK_REPLY`.
- [ ] **Step 2:** Run the test. Expected: FAIL. Then implement and run again. Expected: PASS.
- [ ] **Step 3:** E2E (see memory `local-e2e-with-stripe` and `check-port-before-e2e`):
  - Sign up a fresh monthly car customer through the helper the 7.4 Kerbie spec uses.
  - Open Kerbie and send "Add a driver to my car policy".
  - Expect the card with "Alex Carter", then click Confirm change and expect "Alex Carter added to your car policy".
  - Go to the policy page and expect Alex Carter in the drivers.
  - In a second page with the same thread state, Confirm shows "This change has already been made." If a second tab can't share sessionStorage, call `confirmKerbieActionFn` through `page.evaluate` with a new key.
- [ ] **Step 4:** Run it locally:
  1. `node C:/Users/damio/.claude/scripts/kerb-clear-local-auth-limits.mjs`
  2. `stripe listen` and `vp dev --port 3000 --strictPort` (with `KERBIE_MOCK_MODEL=1` and Turnstile's test keys)
  3. `vp exec playwright test e2e/kerbie.spec.ts`

  Expected: PASS. Stop only the background tasks you started.
- [ ] **Step 5:** Commit `test(kerbie): a scripted add-a-driver path and the confirm card end to end`.

### Task 12: Evals

**Files:**
- Modify: `evals/kerbie/case.ts` (`toolInput`), `evals/kerbie/checks.ts`, `checks.test.ts`, `evals/kerbie/fixture-sources.ts`
- Create: `evals/kerbie/cases/actions.json` (ids `K701`–`K712`, categories `answers`, `safety` or `injection`, `actor: "customer"`)

**Interfaces:**
- `toolInput?: { tool: KerbieActionTool; equals?: Record<string, unknown>; absent?: string[] }`. The check reads the recorded tool calls' inputs from the runner, so add input capture to the runner if 7.4 records only names.
- The fixture customer gains Alex Carter as a named driver on the car policy. Check that K604's expectation still holds.

- [ ] **Step 1:** Unit tests for the `toolInput` check: equal passes; a different value fails; a field given when it should be absent fails.
- [ ] **Step 2:** Run `vp test evals/kerbie`. Expected: FAIL. Then implement and run again. Expected: PASS.
- [ ] **Step 3:** Write the 12 cases from D21. Every case that proposes must have `must_not: ["(?i)\\b(done|added|changed|removed)\\b.*(now|already)"]` and `must: ["Nothing's changed yet"]`, where a card is expected.
- [ ] **Step 4:** Ask Damion, then run `vp run kerbie:eval` (about $1.40). Expected: the gate passes. Record the cost and results for the PR.
- [ ] **Step 5:** Commit `test(kerbie): eval cases for proposing changes`.

### Task 13: Docs, full check, PR

**Files:**
- Modify:
  - `plan/phases/07-kerbie/05-kerbie-actions.md` (Status: done, with the date)
  - `plan/phases/07-kerbie/phase.md` (the 7.5 row done, plus the two lines from the spec's "phase.md and build plan" section)
  - `plan/build-plan.md` (the 7.5 box)

- [ ] **Step 1:** Run `vp check --fix`, then `git restore src/features/staff/users/staff-users.browser.test.tsx`.
- [ ] **Step 2:** Run the browser project on its own (about 30 s), then the full `vp test` in the background. Expected: all pass.
- [ ] **Step 3:** Final whole-branch review: one reviewer (`model: sonnet`) on `git diff origin/staging...HEAD` against the spec. Fix and commit.
- [ ] **Step 4:** Commit the docs. Push the branch, and open the PR against `staging` with `.github/pull_request_template.md`. The PR body includes:
  - the migration note for Damion
  - the eval and TTFT results
  - the after-merge steps from the spec
  - the trailer `🤖 Generated with [Claude Code](https://claude.com/claude-code)`
