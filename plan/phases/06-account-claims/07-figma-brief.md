# 6.7 Figma brief: writing a review

**For:** the Figma agent. **Written:** 2 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page, next to the 6.6 frames.

## What this is

A customer reviews one of their policies: stars, a few tags for what the review is about, a title, their words and up to 3 photos. They can edit it later. Every review is checked before it's published, so after sending it says "Waiting for checks".

The Overview invites them with a small "Leave a review" card. The policy page shows their review and where it stands.

The page should feel quick and friendly, like a short form, not a complaint process.

## Rules

- **Use the existing system:**
  - the account shell and header (`177:2850`, Acct / Header `181:3310`);
  - the Overview (`304:9186`–`304:9368`) and the policy page frames;
  - the Stars component (`104:2502`);
  - the 6.5 upload frames for the photo tiles.

  Use tokens, type, cards, badges, buttons and inputs as they are, with no new colours.
- **Draw only what the data has:** a rating, tags from the list below, a title, the text, up to 3 photos and a status. Don't draw a "recommend to a friend" toggle, a product-specific score, a reply from Kerb or helpful votes.
- **Three widths:** Web 1440, Tablet 768 and Mobile 390. If a frame is web only, say so; tablet follows web at 640px.
- **Name the frames** `6.7 / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes.

## Sample data

- **Customer** Jane Carter, shown as "Jane C. · Verified Kerb demo customer".
- **Policy** KRB-482913, car, "Volkswagen Golf · KR24 BXL", active since 12 Mar 2026.
- **Review:** 4 stars, tags Price and Claims. Title "Claim sorted fast". Text: "Someone reversed into me in a car park. I sent photos from my phone the same evening and had the payout within two weeks. Renewal price was fair too."
- **Photos:** two, a rear bumper and a car park.
- **Published date** 6 Oct 2026. **Rejected reason:** "Contains personal details".

## Tags

Six chips, toggled on and off: Price · Buying online · Customer service · Making changes · Claims · Renewal.

## Frames

### 1. Review page, `/account/policies/KRB-482913/review`

Account header with Policies current. Back link "Your policy".

- **Heading:** overline "Review · KRB-482913", title "How’s your car insurance?", the policy line.
- **Form, in this order:**
  1. **Rating:** five large stars, label "Your rating". Under it, a word for the choice: 1 Poor · 2 Fair · 3 Good · 4 Very good · 5 Excellent.
  2. **Tags:** "What’s your review about? (optional)" with the six chips.
  3. **Title:** a text field, "Give it a title".
  4. **Your review:** a textarea with a "0 / 2,000" counter.
  5. **Photos (optional):** "Add up to 3 photos", with tiles as in 6.5. Each tile has a remove button.
  6. **"Shown as Jane C. · Verified Kerb demo customer"**.
  7. **A note:** "We check every review before it appears on our site. Please don’t include your policy number, registration, address or contact details."
  8. **The Turnstile widget**, as on sign-up.
  9. **The button** "Send review".

States to draw:
- **a. Empty.**
- **b. Filled**, with the sample data and two photos.
- **c. Errors:** no rating, a title too short and a review too short. Messages under each field, plus a summary at the top.
- **d. Sending:** the button is busy and the photos are uploading, with progress on each tile.
- **e. Saved, with a photo failure:** "Your review is saved. 1 photo didn’t upload." The tile shows "Try again".
- **f. Thanks:** the form is replaced by the heading "Thanks for your review", "We check every review before it appears on our site. You can edit it from your policy page." and the buttons "Back to your policy" and "Back to overview".
- **g. Editing:** the form filled in, with a status line above it in each of three versions (pending, published, rejected; see 3). The button is "Save changes". The published version adds "Saving sends it for checks again."

Web may put the form in one column at a comfortable reading width (about 640px), with the policy summary to the side. Your call.

### 2. Overview card "Leave a review"

On the Overview, under the stats and above "Your policies" (suggested; move it if it reads better elsewhere):
- "How are we doing?"
- "Tell other customers what it’s like to be insured with Kerb."
- the policy line "Volkswagen Golf · KR24 BXL";
- five empty stars as decoration;
- the button "Leave a review".

Draw it at all three widths, within the existing Overview frames.

### 3. Policy page card "Your review"

A card on the policy page, near Documents. There are four states:

| State | Shows |
|---|---|
| None | "How’s your cover going? Tell other customers." + "Leave a review" |
| Pending | stars, tags, title, first two lines of text, badge "Waiting for checks" (info), "Edit review" |
| Published | same, badge "Published 6 Oct 2026" (success), "Edit review" with "Editing sends it for checks again." |
| Rejected | same, badge "Not published" (warning), the reason "Contains personal details", "Edit and resend" |

## When done

Add a note listing every frame's node ID. They go into the spec's **Sources** and `plan/figma.md`.
