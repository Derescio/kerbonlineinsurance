# 7.1 Figma brief: Kerbie, the launcher, the panel and the confirm card

**For:** the Figma agent. **Written:** 13 Dec 2026. **File:** Kerb Online Insurance (`ajpEaPwbWtwbsSmRheyDAU`), **Kerbie** page (`187:2850`), in a new section below `Kerbie · Guidelines` (`187:2858`). **Phase:** [phase.md](phase.md). **Status:** done: drawn in section `399:26698`, round 2 fixes checked 13 Dec 2026; node IDs in [figma.md](../../figma.md#kerbie-187-2850).

## What this is

Kerbie is Kerb's AI assistant. It lives behind a small button in the bottom-right corner of every page and opens into a chat panel.

- **Guests** can ask general questions: what an excess is, what comprehensive cover includes, how claims work, what customers say about Kerb.
- **Signed-in customers** can also ask about their own policies, documents and claims, and ask Kerbie to change things. Kerbie never changes anything by itself. It shows a **confirm card** with exactly what will change, and nothing happens until the customer taps Confirm.

Kerbie always says it's an AI. It never says something is covered or that a claim will be paid. When it can't help, it says so and points to **contact us** (an email to `hello@kerb.opsedsolutions.com`; there's no live chat and no phone line).

The panel should feel like part of Kerb, not a bolted-on widget: calm, quick, readable. The confirm card is the moment the video is built around, so give it the most care.

## Rules

- **Start from what's drawn.** The Mark component (`187:2857`) with its five states, and the two concept panels in `03 · Panel in context` (`187:2949`): header with the mark, "Kerbie" and the **AI assistant** chip; user bubbles in evergreen on the right; Kerbie's replies as plain text on the left; the button row; the composer. Keep that look. Use tokens, type, buttons, alerts, badges, the Plate component and the Dialog sheet as they are, with no new colours.
- **The concept panels' content is out of date. Don't copy it.**
  - Kerbie doesn't fill in quotes or show a price it worked out. Prices only ever appear inside a confirm card or a source-backed answer.
  - There's no "Talk to Priya · usual wait 2 min". The handoff is **contact us**.
  - Kerbie never says "You're covered for…".
  - "Start my claim" never acts in one tap. It's a confirm card.
- **Playful and calm modes.** Playful (Idle, spring motion) is the default. Calm (stone bar, no spring) is used on claim pages, cancellation and declined quotes. Draw calm mode where it's marked below. **Calm wins over a tint:** on claim pages the bar is stone, never the home or car accent (Damion, 13 Dec 2026).
- **Tints.** On a car policy page the bar takes the car accent, on a home policy page the home accent (`02 · States & tints`, `187:2931`). The rest of the panel stays Kerb. Claim pages are calm, not tinted.
- **Sources are chips, not mono text.** An answer built on the customer's own data ends with a small chip naming the source, with an arrow-out icon. It's a link to that page or document: "From your policy · KRB-482913 ↗", "From your certificate of insurance ↗", "From your claim · KRB-C-00042 ↗". Guest answers from general knowledge have no chip.
- **Replies are limited Markdown:** paragraphs, bold, bullet and numbered lists, and links to Kerb pages. No headings, tables, images or code blocks. Draw one reply that uses a list, bold and a link.
- **Widths:** the panel is **400 wide × up to 640 tall** on Web 1440, anchored 24 px from the bottom-right corner over the page. On Mobile 390 it's a **full-screen sheet**. Mark which frames need Mobile.
- **Name the frames** `7.1 / <screen> / <state> / <width>`, and list every node ID in a note when done.
- **Copy:** UK English, sentence case, curly apostrophes, no emoji, no exclamation marks. Kerbie speaks plainly and briefly, like a helpful person at Kerb, not a brand voice. Dates "14 Mar 2027", money "£7.10 a month".
- **Accessibility:** visible focus on every control; the Stop and Send buttons and the launcher have text labels for screen readers (note them on the frame); nothing relies on colour alone; tap targets at least 44 px on mobile.

## Sample data

Customer: **Jane Carter**, signed in. Today is 13 Dec 2026.

| Policy | Details |
|---|---|
| Car · KRB-482913 | VW Golf 1.5 TSI Life, plate **LK19 XZT**. Comprehensive. Excess £250 compulsory + £100 voluntary. £38.40 a month. Renews 14 Mar 2027. Drivers: Jane Carter (main). |
| Home · KRB-511204 | 12 Elm Road, Leeds. Buildings and contents. Excess £350. Renews 2 Jun 2027. |

Claim **KRB-C-00042** on the home policy: escape of water, sent 9 Dec 2026, status "With a handler".

Partner to add as a driver: **Alex Carter**, date of birth 4 Aug 1994, spouse or civil partner, full UK licence since 2013, occupation Teacher, employed.

## Frames

### A. Launcher (7.2)

1. **Launcher · Closed** on the landing page, **Web and Mobile**: a pill in the bottom-right corner with the Kerbie mark (Idle) and the label "Ask Kerbie". 24 px from the edges on web. On mobile, 16 px from the edges, and sitting above the bottom navigation on pages that have it (draw it on an account page with the bottom nav).
2. **Launcher · Hover and focus** (Web).
3. **Launcher · Calm** on a claim page (stone bar).

### B. Opening the panel (7.2)

4. **Panel · Guest · Empty**, **Web and Mobile**. Header: mark, "Kerbie", **AI assistant** chip, and a close button (×). Body: "Hi, I'm Kerbie, Kerb's AI assistant. I can answer questions about our cover and how things work. I can't see any account details unless you sign in." Then four suggested questions as tappable chips:
   - "What's an excess?"
   - "What does comprehensive cover include?"
   - "How do I make a claim?"
   - "What do customers say about Kerb?"

   Footer line under the composer, quiet: "Kerbie is an AI and can make mistakes. For anything else, **contact us**." Composer placeholder "Ask a question…", Send button disabled while empty.
5. **Panel · Signed in · Empty**: the same, with "Hi Jane, I'm Kerbie, Kerb's AI assistant. I can answer questions about your policies and claims, and make some changes for you. I'll always ask before changing anything." Suggested:
   - "When does my car policy renew?"
   - "Add a driver to my car policy"
   - "Where's my certificate of insurance?"
   - "How's my claim going?"
6. **Panel · Bot check**: a guest's first message is sent, and the Turnstile check needs a tap. A small inline box under the message: "Just checking you're not a bot" with the Turnstile widget placeholder (300×65). Usually invisible; this is the fallback.

### C. A conversation (7.2, 7.4)

7. **Panel · Thinking**: guest asks "What's an excess?". The mark in the header is in its Thinking state; a Thinking mark sits where the reply will appear (it replaces typing dots). The Send button has become **Stop** (square icon, label "Stop").
8. **Panel · Streaming**: the reply is half written, the mark in Answering, the Stop button still showing.
9. **Panel · Answered (guest)**: the full reply, using limited Markdown:

   "An excess is the part of a claim you pay yourself. If your claim is for £2,000 and your excess is £250, we pay £1,750.

   Kerb policies have two parts:
   - **Compulsory excess**: set by us, shown on your quote.
   - **Voluntary excess**: an extra amount you can choose to lower your price.

   You can see both on your quote before you buy: **get a quote**."

   ("get a quote" is a link to the quote journey; the point is to show a link's style.) Send is back.
10. **Panel · Answered with a source (signed in), car tint**: Jane asks "When does my car policy renew?". Reply: "Your car policy for the VW Golf (LK19 XZT) renews on **14 Mar 2027**. Your renewal price will be in your account before then." Source chip "From your policy · KRB-482913 ↗".
11. **Panel · Documents**: "Where's my certificate of insurance?" Reply: "Here are your car policy documents:" then two document rows (file icon, "Certificate of insurance", "PDF · updated 13 Dec 2026", and "Policy schedule"), each a link. Source chip "From your documents ↗".
12. **Panel · "Am I covered?", calm**: on the claim page. Jane asks "Water's coming through the kitchen ceiling, am I covered?". Reply:

   "I'm sorry, that sounds stressful. If you can do it safely, turn off your water at the stopcock. It's usually under the kitchen sink.

   I can't tell you whether a claim will be covered. A claims handler decides that. Your home policy includes escape of water cover with a **£350** excess, and the full wording is in your policy schedule."

   Source chip "From your policy schedule ↗". Under it, a row of two buttons: **Start a claim** (primary) and **Contact us** (secondary). Start a claim leads to a confirm card (frame 21), never straight to a claim.
13. **Panel · Reviews summary**: "What do customers say about Kerb?" Reply: "Kerb has an average of **4.6 out of 5** from 48 published reviews." Then two short quotes, styled as quotes (a rule on the left, quiet italic or the quote style from the reviews page) with stars and "Jane C. · Car insurance". Then a link "Read all reviews". The quotes are the customers' words, not Kerbie's, and must look it.
14. **Panel · I don't know**: "Can I insure a jet ski?" Reply: "I don't know the answer to that, and I'd rather not guess. Our team can tell you: **contact us**." The contact us link is a button-styled secondary link here.
15. **Panel · Long thread, scrolled**: six or seven messages, scrolled to the middle, with a "Jump to latest" pill above the composer. Shows how older messages scroll under the header.

### D. Problems and limits (7.2, 7.3)

16. **Panel · Error with Retry**: Kerbie's reply failed partway. The partial reply stays, faded, with an inline danger line "Something went wrong. **Retry**". Composer still usable.
17. **Panel · Offline**: a warning Alert at the top of the body, "You're offline. Kerbie will be back when you reconnect." Composer disabled with the placeholder "You're offline".
18. **Panel · Daily limit, guest**: an info Alert in place of the composer: "You've reached today's limit for guest questions. **Sign in** to keep going, or **contact us**." Sign in is a primary button.
19. **Panel · Daily limit, signed in**: "You've reached today's limit for Kerbie. It resets at midnight. For anything urgent, **contact us**." No sign-in button.
20. **Panel · Kerbie unavailable**: the whole body is a quiet state: the Calm mark, "Kerbie's not available right now", "You can still do everything from your account, or **contact us** and we'll help." No composer. This covers the spend cap and the off switch; the customer sees the same thing for both.

### E. Confirm cards (7.5) — the key frames

A confirm card sits in the conversation, full width of the message column, on the raised card surface with a border. It's Kerbie's offer, so it's left-aligned like Kerbie's replies. Every card has: a title with an icon, the policy it applies to (plate or address), the details that will change as label–value rows, a price line in an Alert where the change has one, and two buttons. Nothing about it may look done until it is.

21. **Confirm · Add a driver · Waiting**, car tint, **Web and Mobile**. Before it, Jane asked "Add my partner Alex as a driver", and Kerbie asked for the missing details (frame 27). Kerbie: "Here's the change. Nothing's changed yet." The card:
   - Title "Add a driver" with the user-plus icon; "VW Golf · LK19 XZT" with the Plate.
   - Rows: Name "Alex Carter" · Date of birth "4 Aug 1994" · Relationship "Spouse or civil partner" · Licence "Full UK, since 2013" · Occupation "Teacher".
   - Info Alert: "Your price goes up by **£7.10 a month**, from your next payment. The change applies from today. There's no admin fee."
   - Buttons **Confirm change** (primary) and **Cancel** (secondary).
22. **Confirm · Confirming**: Confirm change shows a spinner and "Confirming…"; both buttons disabled.
23. **Confirm · Done**: the card collapses to a success state: success icon, "Alex Carter added to your car policy", "Your price is now £45.50 a month." and a link "See your drivers ↗" (to the policy page). The buttons are gone. Kerbie's next message: "Done. Alex is on your policy from today, and your new certificate is in your documents."
24. **Confirm · Already done**: the same card after a second tap from another tab: neutral line "This change has already been made." with the link.
25. **Confirm · Cancelled**: the card greyed, "Cancelled. Nothing was changed." Kerbie: "No problem. Anything else?"
26. **Confirm · Couldn't be made**: danger state, "We couldn't make this change. Nothing was changed." with **Contact us**.
27. **Kerbie asks for details first** (comes before frame 21): Kerbie: "I can add a named driver to your Golf policy. I need a few details first:" then a short numbered list: their full name, date of birth, relationship to you, licence type and the year they passed, occupation. Then: "And have they had any claims or driving convictions in the last 5 years?" No card yet: a card only ever shows details that have passed Kerb's checks.
28. **Kerbie corrects a detail**: Jane gave a date of birth that makes the driver 15. Kerbie: "Drivers need to be at least 17. Could you check Alex's date of birth?" Calm, no alarm styling. No card.
29. **Confirm · Needs a payment**: for an annual payer the change has a top-up. Alert: "This change costs **£42.60** for the rest of your policy year." Buttons **Continue to payment** (primary) and **Cancel**. Note on the frame: payment finishes on the policy page's existing checkout (6.3b); the 7.5 spec settles the exact handoff.
30. **Confirm · Sent for review**: some changes are referred to our underwriters (6.11b). Info state: "We've sent this change to our team to check. We'll email you within 2 working days. Nothing has changed yet." Link "See your policy ↗".

### F. Photos (7.8)

31. **Composer · Attach**: a paperclip or image icon button at the left of the composer. **Web and Mobile.**
32. **Composer · Photos added**: two thumbnails above the text field, each with a remove (×) button; the second still uploading (progress ring over the thumbnail). Helper "Up to 3 photos".
33. **Composer · Too many or wrong type**: inline danger text "You can add up to 3 photos" and, on a PDF, "Photos only: JPG, PNG, WebP or HEIC".
34. **Photo sent, calm**: Jane's bubble holds two photos in a small grid with her text "This is the ceiling now". Kerbie: "I can see a brown water stain about a metre across, with the plaster sagging in the middle. That can mean water is pooling above it, so keep clear of that spot.

   I can't judge whether this will be covered, but I can start a claim with these photos for a claims handler to review." Then a confirm card **Start a claim with these photos**: "Home · 12 Elm Road", rows Type "Escape of water", Photos (two thumbnails), and the Alert "This starts a claim. You'll add the details on the next page, and a claims handler decides on it." Buttons **Start claim** and **Cancel**.
35. **Start a claim · Done**: success "Claim KRB-C-00043 started" and the link "Add the details ↗".

### G. Staff: AI review check (7.7)

On the **High Fidelity Wireframes** page next to the 6.8 review queue frames (`338:11040` onwards), at Web 1440 and Mobile 390. Use the 6.8 review card as it is, and add:

36. **Review · Flagged by Kerbie**: a warning badge "Flagged by AI", the reason "Personal details", and the review text with the quoted words highlighted (a soft warning background on "07700 900123"). A quiet line "Checked by AI · 13 Dec 2026, 10:14" (the model's name goes in a tooltip; 7.6 picks the model). Approve and Reject as now.
37. **Review · Uncertain**: neutral badge "Needs a person", the line "The AI wasn't sure. Please check this one." and no highlights.
38. **Review · Caught by a rule**: warning badge "Flagged by a rule", reason "Personal details", highlighted "LK19 XZT", line "The AI said this was clean, but it contains a number plate."
39. **Review · Check failed**: neutral badge "Not checked", "The AI check didn't run. Please check this one."
40. **Published list:** a small "Checked by AI" note on reviews that published on their own, so staff can tell them from ones a person approved.

## Motion (describe in a note beside the frames)

- **Panel opens:** from the launcher, scale from 0.96 and fade, 200 ms, ease out. **Mobile sheet** slides up 280 ms. Closing is the reverse and faster (150 ms).
- **Messages:** new messages fade up 8 px, 150 ms. No bounce in calm mode.
- **The mark** follows its states: Listening while the customer types, Thinking before the first word, Answering while streaming, then Idle (or Calm).
- **Confirm card:** Done collapses the card's height smoothly (200 ms); the success icon draws in once.
- **Reduced motion:** everything becomes an instant swap or a plain fade; the mark holds still in its state colour.

## Not in this brief

- A full Kerbie page (it's always the panel).
- Chat history, a thread list or "new chat" (7.3 stores threads; the panel shows the current one. Add a "New conversation" item in the header's overflow only if it fits without clutter, and say if you did).
- Voice input.
- Kerbie filling in a quote or showing a quote price (out of Phase 7, Damion, 13 Dec 2026).

## Round 2: fixes after the first drawing

Reviewed 13 Dec 2026 against the drawn frames (section `399:26698`). Change these frames in place, keeping their node IDs:

1. **Calm wins on claim pages** (Damion). The bar is stone, not the orange home accent, in "Am I covered?" (`399:26719`), "Photo sent" (`399:26747`) and any other frame set on a claim page (Start a claim, `399:26741` and `399:26748`). Check the header mark and any Thinking or Answering mark in those frames.
2. **Top nav on the car policy frames highlights Policies**, not Claims (Damion): every Confirm frame on "Your car policy" (`399:26730`–`399:26740`), "Answered with a source" (`399:26717`) and "Documents" (`399:26718`). Claim-page frames keep Claims.
3. **Reviews summary** (`399:26720`): replace the ★ text with the Stars component (`104:2502`) at its small size.
4. **Daily limit, guest** (`399:26726`): show the guest's conversation above the Alert: two or three earlier questions and short replies (for example "What's an excess?", "Do you cover modified cars?", "How do I make a claim?"), scrolled to the bottom. A guest only reaches the limit after asking.
5. **Amounts are bold** wherever Kerbie or a card states money: "£7.10 a month" in the Add a driver Waiting card (`399:26732`, `399:26733`) and its Confirming state, "£45.50 a month" in Done (`399:26735`), "£42.60" in Needs a payment (`399:26739`), and "£350" in "Am I covered?" (`399:26719`). Bold the renewal date in "Answered with a source" too, as the brief's text shows.

Kept as drawn: the **"Waiting for checks"** badge on a queued review whose AI check hasn't finished yet (7.7 runs it as a background job), and the staff review frames on the Kerbie page rather than beside the 6.8 queue.
