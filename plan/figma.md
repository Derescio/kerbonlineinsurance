# Figma map

File: [Kerb Online Insurance](https://www.figma.com/design/ajpEaPwbWtwbsSmRheyDAU/Kerb-Online-Insurance), key `ajpEaPwbWtwbsSmRheyDAU`. Checked 24 Oct 2026; re-audited 29 Oct 2026 through the Figma MCP. Node IDs go in each slice's **Sources**.

**Build from High Fidelity.** Use Lo Fidelity only where a screen has no high-fidelity version yet.

## Pages

| Page | Node | Used by |
|---|---|---|
| High Fidelity Wireframes | `32:15957` | Phases 3, 5, 6: the build source |
| Lo Fidelity Wireframes | `18:7822` | Layout reference, landing variations |
| Account · Web | `177:2850` | 4.3 auth screens, 6.3 settings, 6.x policy management, 6.8 admin |
| Kerbie | `187:2850` | 7.1 Kerbie mark, panel, states, confirm cards, photos and the AI review check |
| Foundation Design | `4:2` | 2.1 tokens and fonts |
| Actions | `4:5` | 2.2 |
| Display | `4:7` | 2.2 |
| Forms | `4:6` | 2.3 |
| Feedback | `4:9` | 2.4 |
| Navigation | `4:8` | 2.4 |
| Insurance | `4:10` | 2.4 |
| Icons | `4:4` | 2.x (icon set) |
| Competitor | `48:4449` | Research only (see [research/competitors.md](research/competitors.md)) |
| Promotion Page | `128:11021` | Device mockups for marketing, not a build source |
| Cover | `0:1` | — |

## High Fidelity Wireframes (`32:15957`)

| Frame | Node | Phase |
|---|---|---|
| Landing page – Web (Variants, Responsive variants) | `53:1920` | 3 |
| Quote & Policy – Web | `37:32276` | 5 |
| Quote & Policy – Tablet | `37:33059` | 5 |
| Quote & Policy – Mobile | `37:33842` | 5 |
| Claims – Web | `37:29813` | 6 |
| Claims – Tablet | `37:30650` | 6 |
| Claims – Mobile | `37:31506` | 6 |
| Rating / 5 Stars (component) | `104:2502` | 6.7, 6.9 reviews |
| 6.7 / Review page (Empty, Filled, Errors, Sending, Saved · photo failure, Thanks, Editing · waiting for checks / published / not published; Web 1440, Tablet 768, Mobile 390) | `319:10662`–`319:10714` | 6.7 |
| 6.7 / Overview / Leave a review (Web, Tablet, Mobile) | `323:9628`, `323:9688`, `323:9748` | 6.7 |
| 6.7 / Policy page / Your review (None, Pending, Published, Rejected; Web, Tablet, Mobile) | `323:9924`–`323:11448` | 6.7 |
| 6.7b / Review page · title ideas (Web 1440, Mobile 390) | `330:10089`, `330:10261` | 6.7b |
| 6.8 / Reviews (Waiting, Published, Rejected, Review changed, Review published toast; empty Waiting, Published, Rejected; No access; Web 1440, and Waiting and Review changed at Mobile 390) | `338:11040`, `338:11504`, `338:11662`, `338:11807`, `338:13817`, `338:13943`, `338:14054`, `338:14150`, `338:14243`; mobile `338:11278`, `338:12048` | 6.8 |
| 6.8 / Reject dialog (Reason selected, Choose a reason error), Take down dialog, Photo dialog (Web 1440, Mobile 390) | Reject `338:12246`/`338:12942`, error `338:12491`/`338:13169`; Take down `338:12717`; Photo `338:13377`/`338:13597` | 6.8 |
| 6.8 / Console menu · Open (Mobile 390) | `338:14345` | 6.8 |
| 6.8b / Staff (Active, Deactivated, empty Deactivated, Added toast, Changed, No access; Web 1440, and Active at Mobile 390) | `344:14651`, `344:15018`, `344:15082`, `344:15372`, `344:15756`, `344:15931`; mobile `344:14849` | 6.8b |
| 6.8b / Add staff (Default, Email not found), Change roles (Priya Shah, Own admin access, Refused), Deactivate, Reactivate, Confirm it's you (Web 1440, and Add staff and Deactivate at Mobile 390) | Add `344:15244`/`344:16944`, not found `344:15308`; Change roles `344:15436`, `344:15500`, `344:15564`; Deactivate `344:15628`/`344:17126`; Reactivate `344:15692`; Confirm `344:15820` | 6.8b |
| 6.8b / Console menu · Open, with Staff (Mobile 390) | `344:17255` | 6.8b |
| 6.8c / Audit log (Newest at Web 1440, Tablet 768 and Mobile 390; Filtered, older page, details; Empty results; No access) | Newest `349:12471`/`349:12498`/`349:12509`; Filtered `349:13132`/`349:13430`; Empty `349:16634`/`349:16847`; No access `349:16944`/`349:17165` | 6.8c |
| 6.8c / Person picker, Customer lookup (Not found, Rate limited), Action filter (Grouped by area) | Picker `349:13624`, mobile filters `349:13882`; Not found `349:14055`; Rate limited `349:14262`; Action `349:14601` | 6.8c |
| 6.8c / Verify chain (Checking, Intact, Chain broken, Broken link, Bad genesis, Unknown signing key, Daily anchor mismatch, Daily anchor unreadable, Empty log verified) | `349:14847`, `349:15082`/`349:15317`, `349:15437`/`349:15715`, `349:17660`, `349:17896`, `349:18132`, `349:15838`, `349:16065`, `349:16292` | 6.8c |
| 6.8c / Staff · View activity (Active, Deactivated) | `349:17272`/`349:17434`, `349:17571` | 6.8c |
| 6.9 / Reviews (All at Web 1440, Tablet 768 and Mobile 390; Car; 2 stars, also Mobile; No matches; No reviews yet; Photo open, also Mobile) | All `356:14435`/`356:14469`/`356:14473`; Car `356:14439`; 2 stars `356:14443`/`356:14477`; No matches `356:14447`; No reviews yet `356:14451`; Photo open `356:14455`/`356:14481` | 6.9 |
| 6.9 / Landing (Trust strip with rating; What customers say; Web 1440 and Mobile 390) | Trust strip `356:14459`/`356:14485`; What customers say `356:14464`/`356:14490` | 6.9 |
| 6.10 / Claims (Unassigned at Web 1440 and Mobile 390; Mine; Everyone filtered to a handler; Handler and Status selects open; No unassigned claims; No matching claims; No access) | Unassigned `367:16041`/`367:16189`; Mine `367:16250`; Everyone `367:16398`; Handler select `367:16546`; Status select `367:16694`; empty `367:16842`, `367:16990`; No access `367:23802` | 6.10 |
| 6.10 / Claim (Received unassigned; Being assessed at Web 1440 and Mobile 390; Internal note tab; Approved without and with settlement; Paid; Declined; Admin view; Changed while viewing) | `367:17138`; `367:17286`/`367:17434`; `367:17495`; `367:17643`, `367:17791`; `367:17939`; `367:18087`; `367:18235`; `367:23249` | 6.10 |
| 6.10 / Dialogs (Approve; Decline default, errors, reason open; Reopen; Record settlement default and excess over amount, also Mobile; Mark as paid; Reassign; Confirm it's you), toasts and the console menu | Approve `367:20626`; Decline `367:20801`, `367:20999`, `367:21208`; Reopen `367:21414`; Record settlement `367:21548`/`367:21720`, `367:21932`/`367:22105`; Mark as paid `367:22318`; Reassign `367:22450`; Confirm `367:22663`; toasts `367:23396`, `367:23501`, `367:23631`, `367:23718`; menu `367:23827` | 6.10 |

## Quote · Phase 5 additions, Web (`222:6701`)

Drawn by Damion on 9 Nov 2026 to fill the gaps in the `Quote & Policy` journey above. Web only: tablet and mobile adapt these with the existing `Quote & Policy – Tablet / Mobile` frames (Damion, 9 Nov 2026). The header in these frames is a placeholder; the build uses the live site header from 3.1, and Figma is updated to match later.

| # | Screen | Node | Slice |
|---|---|---|---|
| 01 | Quote start: type picker + postcode from the link | `222:6702` | 5.1 |
| 02 | Coming soon, with car and home offered instead | `222:6717` | 5.1 |
| 03 | Home quote referred. Built in 5.5 with sample home answers; "Your quote is saved" becomes "Sign in to send this for review" until 5.6 (5.5, decision 12) | `222:6732` | 5.5 |
| 04 | Bundle partially declined (home declined, car buyable). Built in 5.5 with sample home answers; shown for real in 5.7b, with the car's own total (5.7b, decision 5) | `222:6747` | 5.5 / 5.7b |
| 05 | Home · Property. Built in 5.4b's frame after a home "Tell us about you" step (name and date of birth, not drawn); a Bedrooms field is added, and the address list is made up for the postcode (5.7, decisions 3 and 4) | `222:6762` | 5.7 |
| 06 | Home · Contents & security. Built in 5.4b's frame as drawn (5.7, decision 5) | `222:6777` | 5.7 |
| 07 | Home · Past claims. Built in 5.4b's frame, up to 5 claims (5.7, decision 6) | `222:6792` | 5.7 |
| 08 | Car · Enter registration. The build adds the demo plates under the box; `KR24 BXL` is only the placeholder, since the lookup knows just the six demo plates (5.2, call 6) | `226:624` | 5.2 |
| 09 | Car · Manual vehicle picker (make → model → year → variant). Replaced by Revamp R01 (5.4b) | `226:639` | 5.2 |
| 10 | Car · Vehicle not found | `226:654` | 5.2 |
| 11 | Car · Licence & driving. Replaced by Revamp R04 (5.4b) | `226:669` | 5.3 |
| 12 | Car · Claims & convictions. Built as "Claims" without the convictions card (5.3, decision 3); Figma loses it too. Replaced by Revamp R05/R06 (5.4b) | `226:684` | 5.3 |
| 12a | Car · Named drivers (drawn 11 Nov 2026). Built without the convictions question (5.3, decision 3). Replaced by Revamp R07/R08 (5.4b) | `235:1638` | 5.3 |
| 13 | Cover cards & comparison (1440 wide). Its monthly figures (annual ÷ 12) and footnote are out of date: paying monthly costs 10% more, so £458.40 a year is 12 payments of £42.02 (5.4, decision 1). Built in 5.5 with the real figures, a voluntary excess, the pay cards and a price breakdown; the table is hidden on a phone | `226:699` | 5.5 |
| 14 | Before payment · Sign in. Built in 5.6 in 5.4b's frame without the "Quote saved" badge or "Cover starts" line (neither is true before the save); the intro reads "We’ll save your quote and selected cover when you sign in. You’ll review your payment details next." (5.6, decisions 3 and 8) | `226:714` | 5.6 |
| 15 | Before payment · Create account. Built in 5.6 as screen 14, with "…when you create your account."; after sign-up, "Check your inbox" adds "Your quote is saved to your new account. Confirm your email, sign in, and you’ll find it under Your saved quotes." (5.6, decisions 1 and 3) | `226:729` | 5.6 |
| 16 | Retrieve quote · Access (email link): **not built**, sign-in only (Damion, 9 Nov 2026) | `226:744` | — |
| 17 | Retrieve quote · Saved quotes. Built in 5.6 in 5.4b's frame without the Stepper, with four badges: Ready to buy, Under review, Bought and Expired (5.6, decision 10) | `226:759` | 5.6 |
| 18 | You're covered. Built in 5.6; "Your policy documents" and "View policy" wait for 6.2, and the email line reads "A confirmation has been sent to {email}. You can also see your policy in your account." (5.6, decision 9) | `226:774` | 5.6 |
| 19 | Car · Referred. "Your car quote is saved" becomes "What happens next?" and "Sign in to send this for review" until 5.6 (5.5, decision 9) | `226:789` | 5.5 |
| 20 | Car declined · Home available. On the car journey the home card offers "Get a home quote"; the half as drawn waits for a home quote (5.7) (5.5, decision 10) | `226:804` | 5.5 |
| 21 | Start a car + home bundle. Built in 5.5 after Choose cover: "Car quote saved" reads "Your car quote", and the footnote shows the 8% saving. "Add home insurance" starts the home steps bundled with the car in 5.7b, or goes straight to home's Choose cover when the home is already answered (5.7b, decision 2) | `230:1434` | 5.5 / 5.7b |
| 22 | Home quote & choose cover (1440 wide). Home's Choose cover is built in 5.7 from screen 13 with home's levels and extras and no voluntary excess. The bundle half is built in 5.7b under the breakdown: "Your car quote" (not "still saved"), Car and Home at their prices after the saving, "Bundle saving", "Together", and the 8% saving shown where Figma says "no bundle discount"; home's own tiers, not the drawn buildings/contents split. Off a bundle, the page offers "Add car insurance" (5.7b, decisions 3 and 4) | `230:1449` | 5.7 / 5.7b |

**About you (5.3):** the `Quote & Policy – Web` step "Tell us about you and your car" (`157:10429`) is the car journey's About you screen, before screen 11. It's built as "Tell us about you", without the overnight parking question (moved to 11) or the confirmation box (moved to 12). Replaced by Revamp R03 (5.4b).

**Confirm and pay (5.6):** the `Quote & Policy – Web` Purchase frame (`157:11256`) is built as "Confirm and pay" in 5.4b's frame, after screens 14 and 15. It adds a cover start date (today up to 30 days ahead, tomorrow by default), "How would you like to pay?" with 5.4b's annual and monthly cards, and the demo cards under the card form. The frame's one confirmation line becomes two tick boxes: "I confirm my details are correct" and "I agree to the policy terms and understand my cover" (5.6, decision 6).

**Confirm and pay, the card column (5.6b):** the Purchase frame's card form is now Stripe's embedded Checkout form, mounted under "Continue to payment" (the "Car insurance · Purchase" overline above it is Kerb's copy). Its fields are Stripe's, so they aren't drawn in Figma; the test-card line sits under the form.

**Stepper:** both journeys use "Your details · Your quote · Choose cover · Buy" (Damion, 9 Nov 2026). Screens 05–07 draw a home-only Stepper; property, contents and claims are the three parts of "Your details".

**To update in Figma:** screens 21 and 22 say "no bundle discount", but bundles keep the 8% discount from rating tables v1 (Damion, 9 Nov 2026). Show the saving instead.

## Quote · Revamp, Web (`249:5806`)

Drawn by Damion on 12 Nov 2026 after the 5.4 manual check, and built in 5.4b. The car journey in its own frame: a journey header with the Stepper and "Need help?", the details tabs, a "Your car" card and a help card beside every step, and a one-line footer. 1280 wide; tablet and phone stack the right-hand cards (5.4b, call 12). They replace screens 09, 11, 12 and 12a and the About you frame (`157:10429`); screens 08 and 10 have no Revamp frame and move into it as they are. 5.5's screens (13, 19, 20, 03, 04, 21) take this style without being redrawn (5.4b, decision 3).

| # | Screen | Node | Slice |
|---|---|---|---|
| R01 | Choose your car | `249:5807` | 5.4b |
| R02 | Your car, confirmed | `249:5858` | 5.4b |
| R03 | Tell us about you | `249:5907` | 5.4b |
| R04 | Your licence and driving | `249:5967` | 5.4b |
| R05 | Your driving history, with an incident | `249:6028` | 5.4b |
| R06 | Your driving history, no incidents | `249:6092` | 5.4b |
| R07 | Who else will drive your car?, with a driver | `249:6143` | 5.4b |
| R08 | Who else will drive your car?, nobody else | `249:6226` | 5.4b |
| R09 | Your quote is ready (pay annually or monthly) | `249:6275` | 5.4b |
| R10 | Let's review your named driver. Only the declined version is drawn; the referred wording is 5.4b's (call 11) | `249:6337` | 5.4b |

**Differences from the frames:** the demo notice bar stays above the journey header, and the footer has no Accessibility link until there's a statement to link to; Help, "Need help?" and "Contact us" open the hello@ inbox (5.4b, decision 4). The frames' sample content (the Oshawa address) isn't copied.

## Lo Fidelity Wireframes (`18:7822`)

| Frame | Node |
|---|---|
| Variation 1 – Split hero landing (the chosen direction) | `73:5087` |
| Variation 2 – Stacked hero landing | `73:4963` |
| Web / Tablet / Mobile quote journey | `27:12907` / `27:14169` / `27:15450` |
| Web / Tablet / Mobile claims journey | `18:8598` / `18:8202` / `18:7823` |

## Account · Web (`177:2850`)

| Frame | Node | Screens | Phase |
|---|---|---|---|
| Local components · Account | `177:2851` | Auth divider, Google button, brand panel, password hint, code input, Turnstile, backup codes, demo strip; `Acct / Header`; `Plate` (S/M/L); `Ops / Sidebar`; 18 extra icons (below) | 4.3, 6.x |
| Account · Web (auth) | `178:2864` | 01 log in, 02 password error, 02b too many tries, 02c confirm your email first `212:6156` (4.4b), 03 create account, 03b breached password, 03c check your inbox `212:6295` (4.4b), 04 reset password, 05 reset link sent | 4.3, 4.4b |
| Account · Web (recovery and verify) | `205:4404` | 06 set a new password, 06b reset link expired, 07 verify banner (with the Ways to log in / Connect Google panel `209:6239`, 4.4; the banner retired in 4.4b), 07b banner resent (retired in 4.4b), 07c email confirmed, 07d confirm link expired, 08 Google sign-in failed, 08b Google refused, account already exists `209:6005` (4.4). 07d updated in 4.4b (6 hours, email field) | 4.3, 4.4, 4.4b |
| Account · Web (two-factor) | `205:4701` | 09 code, 09b wrong code, 10 backup code, 11a–11c setup (password, scan, backup codes), 12 staff 2FA required, 13 staff "confirm it's you" dialog. Added in 4.6: 09b too many tries `213:6338`, 11a (Google) confirm with Google `213:6290`, 11b (mobile, 390) scan with "Open in authenticator app" first `213:6410` | 4.3, 4.6 |
| Account · Mobile (auth) | `207:5249` | Every screen above at 390 px except 13; 08b `209:6142` and the Connect Google panel `209:6260` added in 4.4 | 4.3, 4.4 |
| Account · Settings | `182:3249` | Personal details (view, editing), notifications, payment methods, communication preferences; 06 Security `276:3822`, 07 Turn off two-factor `276:3885`, 08 Sign out everywhere `276:3900` (added 22 Nov 2026) | 6.3 |
| Account · Policy | `183:3502` | Policy overview, plus the six "Make a change" dialogs. 02 Change car `183:3785` has Current mileage in place of the date (25 Nov 2026). Added by Damion on 25 Nov 2026 for 6.3c: 02b Change car, not found `282:3977`; 02c Change car, choose manually `282:4033`; 08 Home policy, Make a change `282:4089`; 09 Update contents `282:4145`; 10 Update security `282:4201`; 11 Change cover (home) `282:4257` | 6.3b, 6.3c |
| Account · Overview | `258:3602` | 01 Overview `258:3608`, 02 one lapsed policy `258:3635`, 03 no policies yet `258:3659`, 04 avatar menu `258:3683`. Drawn 18 Nov 2026. The bell and Open claims wait for 6.6; the add-product card is 6.1b | 6.1, 6.1b |
| Ops · Admin | `184:3886` | Overview, customers, policies, payments, customer panel, refund dialog. 6.8 builds its sidebar and page layout as `StaffConsole`; the review queue is on High Fidelity Wireframes (`338:11040` onwards) | 6.8 |

## Kerbie (`187:2850`)

| Frame | Node | Notes |
|---|---|---|
| Kerbie / Mark (component) | `187:2857` | States: Idle, Listening, Thinking, Answering, Calm |
| Kerbie · Guidelines | `187:2858` | Mark directions (A "Kerb line" recommended), states and product tints, panel in context (quote playful, claim calm with handoff). Concept only: its copy is superseded by the 7.1 frames below |
| 7.1 · Kerbie section | `399:26698` | All 7.1 frames, with notes: Motion & reduced motion `399:31926`, Accessibility & handoff `399:31929`, Frame index `399:31931` | 7.1 |
| 7.1 / Launcher (Closed landing Web, Mobile; Closed account navigation Mobile; Hover; Focus; Calm claim) | `399:26702`, `399:26703`, `399:26704`, `399:26705`, `399:26706`, `399:26707` | 7.2 |
| 7.1 / Panel (Guest empty Web, Mobile; Signed in empty; Bot check; Thinking; Streaming; Answered guest; Answered with a source car; Documents; Am I covered? calm; Reviews summary; I don't know; Long thread scrolled) | `399:26709`, `399:26710`, `399:26711`, `399:26712`, `399:26714`, `399:26715`, `399:26716`, `399:26717`, `399:26718`, `399:26719`, `399:26720`, `399:26721`, `399:26722` | 7.2, 7.4 |
| 7.1 / Panel problems and limits (Error with Retry; Offline; Daily limit guest; Daily limit signed in; Kerbie unavailable) | `399:26724`, `399:26725`, `399:26726`, `399:26727`, `399:26728` | 7.2, 7.3 |
| 7.1 / Confirm, add a driver (Details first; Correct a detail; Waiting Web, Mobile; Confirming; Done; Already done; Cancelled; Couldn't be made; Needs a payment; Sent for review) | `399:26730`, `399:26731`, `399:26732`, `399:26733`, `399:26734`, `399:26735`, `399:26736`, `399:26737`, `399:26738`, `399:26739`, `399:26740` | 7.5 |
| 7.1 / Photos (Composer Attach Web, Mobile; Photos added; Too many or wrong type; Photo sent calm; Start a claim Waiting, Done) | `399:26743`, `399:26744`, `399:26745`, `399:26746`, `399:26747`, `399:26741`, `399:26748` | 7.8 |
| 7.1 / Review check (Flagged by Kerbie; Uncertain; Caught by a rule; Check failed; Published list; each Web 1440 and Mobile 390) | `399:27822`/`399:27896`, `399:27957`/`399:28027`, `399:28084`/`399:28158`, `399:28219`/`399:28289`, `399:28346`/`399:28438` | 7.7 |

## Component pages vs the local design-system folder

All 20 local components (`../components/**`) have a matching Figma component set, and the variant names match the `.d.ts` unions. Building blocks (Tab, Step, Coverage feature, Timeline item) are sub-parts, not separate components.

| Page | Component sets (node) |
|---|---|
| Actions `4:5` | Button `5:306` (5 variants × sm/md/lg × default/disabled), IconButton `5:356` |
| Display `4:7` | Badge `6:30`, Tag `6:54`, Card `6:72`, Wordmark `6:82`; **Mobile components** `124:2500` (header, form actions, page heading, car condition, quote progress, bottom navigation) |
| Forms `4:6` | Input `7:96` (default/plate), Select `7:131`, Checkbox `7:157`, Radio `7:179`, Switch `7:197` |
| Feedback `4:9` | Alert `11:105`, Toast `11:173`, Tooltip `11:185`, Dialog `11:266` (modal/sheet) |
| Navigation `4:8` | Tabs `9:50`, Stepper `9:259` (default/compact/bar); Status Bar (iOS) and Bottom Navigation (mobile mockups) |
| Insurance `4:10` | CoverageOption `14:74`, Timeline `14:132` |
| Icons `4:4` | 30 Lucide icons in `Icons / Grid` `4:11`, plus custom `tenant`, `pet`, `condo` (frames, not yet components) |

**Foundations `4:2`:** colour primitives, semantic colours, spacing and radii match `../tokens/*.css` exactly. They are real Figma variables (collection `Primitives`, plus `alpha/*` effect colours) and text styles. A `Rating / 5 Stars` instance sits here too (`98:6015`).

## Gaps found in the audit

- **Missing local sources** that Figma names as its origin: `ui_kits/account/{login,settings,policy,admin}.html` and `guidelines/kerbie-*.html`. Neither is in the parent folder. Figma is the source until they turn up.
- **Text styles with no reusable class:** `Heading/Price`, `Heading/Plan`, `Heading/Dialog`, `Mono/Reference`, `Mono/Plate`. Their values are hard-coded inside `kerb-components.css` (price, dialog title, plan name, plate input). 2.1 adds them as tokens and classes.
- **Icons:** 16 extra Lucide icons on the Account page (mail, pencil, landmark, user-plus, shield, refresh-cw, x-circle, trash-2, layout-dashboard, users, file-warning, file-search, search, undo-2, external-link, circle) and the custom `tenant`/`pet`/`condo`. `Icon.jsx` loads Lucide from unpkg, which the CSP blocks; self-host or use `lucide-react` in 2.2.
- **Fonts:** `../tokens/fonts.css` imports Google Fonts; 2.1 self-hosts woff2 instead.
- **No Menu component**, though the 2.4 test row mentions menus.
- **Mobile components** (Display page) have no local files; build them with the screens that use them (Phase 5).

## Not in Figma yet (design before building)


Nothing at the moment. Add a line here when a slice needs a screen that isn't drawn.
