# Furwell — Hero Product Film (v1)

**Brief.** Story: "The front desk that runs itself." Audience: owners of grooming salons, mobile vans, boarding/daycare and
scooper businesses. Destination: Furwell marketing site hero + X/LinkedIn. Master 16:9 1920×1080 @60 fps, 41 s, silent
(reads muted, no burned captions). Cutdown: 9:16 1080×1920 @30 fps, recomposed per shot.
Brand: ink #111111 on canvas #F5F5F5, white cards, line #E5E5E5; Plus Jakarta Sans (display) + Inter (UI); paw tile lockup.
Accents only from the product: groomer colours #7C3AED (Maya), #0EA5E9 (Jordan), #F59E0B (Priya), success #1F7A4D.

| # | Time (s) | Beat | Surface | Action → result | Camera |
|---|---|---|---|---|---|
| B1 | 0.0–4.0 | Hook | Inbox | Frame 0: a client text is already on screen ("Can Bruno come Friday afternoon instead?"). A second arrives at 0.9 s; unread badges tick. | Held close on the thread, slow settle out by 2.6 s |
| B2 | 4.0–13.0 | Engage/work | Assistant chat | Cursor enters → clicks composer → types "Fill the gaps in tomorrow's schedule" (15 cps) → clicks Send → tool chips stream → reply lands | Push onto composer, ease out to the reply, hold |
| B3 | 13.0–18.0 | Work | Approval cards (in chat) | Cursor presses Approve ×2 → each card turns "Sent" | Push to cards; hold |
| B4 | 18.0–24.0 | Escalate | Calendar (tomorrow) | Three dashed gaps fill with new visits tagged "Booked by Assistant"; header 82% → 100% booked | Wide establish, hold |
| B5 | 24.0–29.5 | Escalate | Routes | Van 1 route drawn; cursor presses "Optimize" → stops reorder, route redraws, 41 → 29 min driving | Push to route card after the click |
| B6 | 29.5–33.0 | Marquee | Kinetic type | "One app for grooming, boarding, daycare and vans." | — |
| B7 | 33.0–37.0 | Payoff | Reports | KPI cards + weekly bars build, then hold to read | Hold |
| B8 | 37.0–41.0 | Close | Lockup | Paw tile + Furwell, "Try it free for 14 days" | Hold |

**Truth notes.**
- Every surface is a code recreation of the real Furwell web app (apps/web at commit after 1fa6290), anatomy and labels taken from
  source and from local screenshots in /home/claude/demo/shots. Simplified for the frame (sidebar trimmed, larger type).
- All people, pets, prices and numbers are scenario data from the local demo seed ("Sudsy Paws Pet Spa", Austin). No real customers.
- Timing is staged; no speed claims. "41 → 29 min" is the scenario route, shown as an example, not a measured saving.
- The assistant needs ANTHROPIC_API_KEY in production; the feature is shipped. Approval cards are the real Suggest/Act flow.
- CTA "Try it free for 14 days" matches TRIAL_DAYS=14 (API default). No user counts or ratings claimed.
