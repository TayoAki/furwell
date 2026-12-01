# Furwell marketing site: spec

Reference studied: moego.pet, for **structure and coverage only**. The copy, brand, imagery and claims are all Furwell's own.

## What we do better than the reference
- Self-serve: "Start free trial" is the primary CTA everywhere; "Watch the demo" plays inline. No forced sales call.
- Shows the real product: every image is a screenshot of Furwell with demo data, and the hero is the product film.
- AI that acts, with guardrails: the assistant, approvals, autopilot, and MCP access from Claude or ChatGPT get their own section.
- Covers pooper-scooper businesses as a first-class type, alongside salons, vans, boarding and daycare.
- Honest proof only: no invented customer logos, user counts, ratings or testimonials. Swap in real ones as they come.
- Answers on the page: a FAQ and an "everything included" grid, instead of sending visitors to other pages.

## Sections (top to bottom)
1. Sticky nav: logo; Who it's for · Features · AI assistant · FAQ; Sign in; Start free trial.
2. Hero: headline and subhead, two CTAs, the trial note, and the hero film in a browser frame (autoplay, muted, loop, poster).
3. Built for your kind of business: 6 cards (salon, mobile, boarding, daycare, pooper scooper, multi-location), each with an icon and what's tuned for it.
4. AI assistant (dark band): chat and approvals screenshots, 4 points (ask or delegate, you choose autonomy, autopilot jobs, connected apps and MCP).
5. Feature rows, alternating: scheduling, online booking (desktop and phone), routes, boarding care, two-way texting, reports and payroll.
6. Everything included: an 18-feature grid.
7. Switching is easy: 3 steps (import clients CSV, set services and hours, share your booking link or widget).
8. FAQ: 7 items, true to the codebase.
9. Final CTA band.
10. Footer.

## Tokens (from apps/web)
ink #111111 · muted #6b6b6b · line #e5e5e5 · canvas #f5f5f5 · tint #f0f0f0 · success #1f7a4d · accents: #7c3aed, #0ea5e9, #f59e0b.
Fonts: Plus Jakarta Sans 700/800 for display (tight tracking), Inter for UI and body. Radii: 12 (controls), 20 to 28 (cards).

## Truth rules for copy
- Trial: 14 days (TRIAL_DAYS). Don't mention pricing amounts until a price is set.
- Reserve with Google: "coming soon" (partner login not set up). QuickBooks: "daily sync".
- The AI assistant needs the server's AI key; that's a deploy detail, not a customer caveat.
