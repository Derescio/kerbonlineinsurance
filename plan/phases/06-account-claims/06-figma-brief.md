# 6.6 Figma brief: the claim page, the bell and Open claims

**For:** the Figma agent. **Written:** 1 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), High Fidelity Wireframes page, next to the 6.5 frames (Submitted Web `293:13845`).

## What this is

A customer who has sent a claim opens it from the Claims centre and sees everything about it in one place:
- where it is now and what happens next;
- what was paid and when, once a payout is agreed;
- the conversation with their claims handler;
- the photos and documents they've sent.

They can reply to the handler and add more photos or PDFs while the claim is open. A bell in the account header shows updates across all their claims and policies.

The goal is a page that answers "what's happening with my claim?" without a phone call. Calm and clear, never alarming, even for a declined claim.

## Rules

- **Use the existing system:** the account shell and header (`177:2850`, Acct / Header `181:3310`), the Claims frames (`37:29813`) and the 6.5 frames (`293:13498`, `293:13382`, `293:13845`). Tokens, type, cards, badges and buttons as they are. No new colours.
- **Draw only what the data has.** Every value below comes from a real column. Don't add fields such as "Preferred contact", a repair garage, a phone number for the handler or a live chat.
- **Real statuses only:** Received → Being assessed → Approved or Declined → Paid (`settled`). Don't draw "Repair arranged" or "We'll confirm the plan" from `157:14050`.
- **Three widths:** Web 1440, Tablet 768 and Mobile 390. If a frame is web only, say so, and tablet follows web at 640px.
- **Name the frames** `6.6 / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes, as in 6.5.

## Sample data (use this across the frames)

- **Claim** KRB-C-20931, car, collision, on the policy "Volkswagen Golf · KR24 BXL". Incident 24 Sep 2026, 17:40, "Tesco car park, LS6". Submitted 24 Sep 2026, 17:58.
- **Statement:** "Reversing out of a space when another car pulled out behind me and hit my rear bumper."
- **Chips:** "Another vehicle involved" and "Rear-ended". Police: No. **Other party:** "Other driver", KX19 ABC.
- **Handler:** Priya Shah (staff display name).
- **Excess:** £350.
- **Settlement:** approved £1,840.00, excess −£350.00, payout £1,490.00, paid to "J Carter ····4821", expected 10 Oct 2026, paid 9 Oct 2026.
- **Home variant**, for one frame: KRB-C-75536, escape of water, "14 Elm Road, LS6 2AB", no other party.

## Frames

### 1. Claim page, `/account/claims/KRB-C-20931`

Account header with the Claims tab current. Back link "Your claims". The page has these sections, in this order on mobile. Web may use two columns (tracker and settlement on the right, as `157:14050` does):

1. **Heading:** overline "Claim KRB-C-20931", a title that says where it is (see the states below), the policy line, and "Last updated 25 Sep 2026 at 09:12". A status badge.
2. **Tracker:** four stages: Claim received · Being assessed · Decision · Paid.
   - A stage that's done shows a tick and the date and time it happened.
   - The current stage shows what happens now and how long it usually takes.
   - Stages still to come are grey, with a one-line "what this means".
   - **Declined** ends the tracker at Decision, with no Paid stage.
3. **Activity:** a dated list, newest first, of everything the customer can see:
   - claim submitted;
   - status changes;
   - "You added 2 photos";
   - "Payout scheduled for 10 Oct";
   - "Payout paid";
   - a handler's note to the customer, when there is one.

   Show the first 5 and a "Show all activity" link. (The tracker shows stages. Activity is the full history.)
4. **Settlement card**, only once approved: approved amount, minus your excess, payout (the big number), paid to "J Carter ····4821", and "Expected by 10 Oct 2026" or "Paid on 9 Oct 2026". A short line: "Your excess is taken off the approved amount."
5. **Messages:** a thread with your claims handler.
   - Handler messages on the left, with the name "Priya Shah · Claims handler" and the time.
   - The customer's on the right.
   - Each day gets a date separator.
   - The composer is at the bottom: a text area (up to 2,000 characters, with a counter near the limit) and "Send".
6. **Photos and documents:** the thumbnails and PDF rows from 6.5's step 3, with counters ("4 of 10", "1 of 5").
   - Files can't be removed after submit, so there's no remove.
   - "Add photos" and "Add documents" are available while the claim is open.
   - A newly added file shows "Added 25 Sep".
7. **Your claim details:** collapsed by default ("Show details"). It holds what the customer declared:
   - incident type, date and time, place;
   - statement;
   - chips;
   - police reference;
   - other parties;
   - the excess.

   Read-only: "To change these, send a message to your handler."

### States of the claim page (draw each at Web and Mobile)

| State | Title | Current stage text | Notes |
|---|---|---|---|
| Received | "We've received your claim" | "An assessor normally picks it up within 1–2 working days." | No messages yet: empty thread "Your handler will message you here. You can also send a message now." |
| Being assessed | "Your claim is being assessed" | "Priya Shah is reviewing it. We'll message you if we need anything." | 2 messages (sample below) plus 1 unread from the handler, marked "New" |
| Approved | "Your claim is approved" | "Your payout of £1,490.00 is scheduled for 10 Oct 2026." | Settlement card "Expected by 10 Oct 2026" |
| Declined | "We can't pay this claim" | The handler's reason as a note, e.g. "The damage happened before your cover started." Followed by "If you disagree, reply below and we'll look again." | No settlement card. Add files hidden; messages still open |
| Settled | "Your claim is complete" | "We paid £1,490.00 on 9 Oct 2026." | Settlement card "Paid on 9 Oct 2026". Composer and Add files hidden; a line "This claim is closed. For anything new, start a claim." |
| Home (Being assessed, Web only) | as Being assessed | — | Policy line "14 Elm Road, LS6 2AB"; no other party; home chips |

**Sample messages:** Priya Shah, 26 Sep 10:05: "Thanks for your claim. I'm looking at it now and will be in touch if I need anything else." · Customer, 26 Sep 12:31: "Do you need any photos?" · Priya Shah, 26 Sep 14:10 (unread): "Yes please, a photo of the other car's registration would help."

### 2. Messages, interaction states (Web and Mobile, can be crops)

- Typing, with the counter at "1,950 / 2,000".
- Sending: the new message appears dimmed with "Sending…".
- Couldn't send: "Not sent. Try again", with a retry link.
- Over the limit: counter in error and Send disabled.

### 3. Adding files after submit (Web and Mobile, crops)

- Uploading: a tile with progress, as in 6.5.
- Added: the tile shows "Added 25 Sep", with no remove.
- At the limit: "This claim has 10 photos, the most we can take."

### 4. The bell (Web and Mobile)

- **In the account header:** a bell icon with an unread count badge ("3"). With none unread: no badge.
- **Open:**
  - Web: a dropdown panel under the bell, 360px wide.
  - Mobile: a full-width sheet from the top, with a close button.
- **Contents:** heading "Updates" and "Mark all as read". Then a list, newest first, up to 10. Each item has:
  - an icon for its kind (claim, payment, policy);
  - a title, e.g. "Your claim has an update";
  - a body, e.g. "KRB-C-20931 is now being assessed.";
  - the age ("2h ago", "26 Sep");
  - an unread dot.

  Clicking an item opens its page. The list scrolls inside the panel.
- **States:** some unread; all read (no dots, no badge); empty ("No updates yet. We'll let you know here when something changes.").
- **Public header:** when signed in, the same bell sits next to "My account" (`6.1`'s signed-in header). Draw it in one Web frame only.

### 5. Overview: Open claims card (Web and Mobile)

The Overview (`258:3608`) stat row gets the fourth card that frame 01 already draws: "Open claims".
- The count (received, being assessed or approved);
- the newest one's reference and status;
- "View claims".

When one has an unread handler message, a line: "1 new message". With no open claims the card shows "0" and "Nothing open". Draw both.

### 6. Claims centre rows (Web and Mobile, crop)

Claims centre rows for sent claims (in progress and past) become links to the claim page:
- a chevron;
- the status badge;
- "Updated 26 Sep";
- a "New message" pill when the handler has written since the customer last looked.

## Hand back

The list of node IDs per frame and state, and anything you couldn't draw from this data.
