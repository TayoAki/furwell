# Balloon decor: what's missing and how to build it

Status: **open for sign-up.** Phases 1–7 below are built and tested (`apps/api/test/events.test.ts`), along with phone bookings from the dashboard for jobs and rentals. What's left is the launch checklist at the bottom: a marketing page and design partners.

Where things live:
- **Core:** `packages/core/src/events.ts` (quote totals, day rules, shopping list) and the `balloons` entry in `industries.ts`.
- **API:** `services/quotes.ts`, `services/events.ts` and `routes/events.ts`.
- **Web:**
  - Dashboard **Quotes** and **Jobs** pages.
  - The **Catalog** page, with supplies per item.
  - **New job** and **New rental** on the calendar.
  - The public `/s/<slug>/quote` request form, the `/q/<token>` quote page, and `/b/<slug>` set-item booking.

## Who the customer is

- Solo decorators and small teams (1–5 people), mostly working from home or a small studio.
- Most of the money comes from custom installs for events: garlands, arches, columns, backdrops, marquee letters, ceiling work. A typical install runs about $250–$2,500.
- Smaller jobs: bouquets and balloon "boxes" picked up or delivered the same day, usually $40–$150.
- Many also rent out backdrops, stands, marquee numbers and neon signs, which is a straight fit for the rental engine shipped in this release.
- Their sales tools today are Instagram DMs, a quote spreadsheet, Venmo deposits and a Google Calendar. Their biggest pains are back-and-forth quoting, unpaid deposits, double-booked Saturdays and chasing final payments.

## How a job works today

1. Inquiry: date, venue, theme and colors, a photo of something they like ("inspo"), rough size, budget.
2. Quote, often with 2–3 options ("8 ft garland $350 / 12 ft garland + 2 columns $620").
3. Customer accepts → pays a 30–50% non-refundable deposit to hold the date.
4. Balloons and materials ordered 3–7 days before the event.
5. Install at the venue in a time window (often hours before the event, sometimes the night before).
6. Optional takedown after the event (an extra fee, sometimes the next morning).
7. Final balance due before or on install day.

## What Furwell already covers

| Need | Already built |
|---|---|
| Booking page, website, gallery, reviews | Site builder, gallery, before/after, reviews |
| Install at the customer's venue | Mobile appointment engine (grooming), travel-aware slots, routes |
| Deposits | `depositPct`, online deposit payment, Stripe Connect payouts |
| Contracts | E-signed agreements per service type (`requiredFor`) |
| Reminders, texts, inbox, AI receptionist | Automations, two-way SMS, AI receptionist and assistant |
| Renting backdrops, stands, marquee letters | **Rental engine** (stock by date, delivery fee, pickup run) |
| Simple fixed-price items (bouquets) | Appointment services with flat prices |
| Invoices, card on file, QuickBooks | Invoices, auto-billing, QuickBooks via Composio |

## The gaps

### 1. Quotes and estimates (the big one)

There's nothing today for a custom price the customer approves. Build it as a general feature, because it also unlocks junk removal, landscaping projects, painting, handyman and tree work.

- **Data:** `quotes` table: business, client, status (`draft` → `sent` → `viewed` → `accepted` / `declined` / `expired`), event date, venue address, valid until, notes, deposit %, a public token, plus `quote_options`, each with line items (name, quantity, unit price, optional photo). The customer picks one option.
- **Staff:** a quote builder in the dashboard with line items from a saved catalog ("8 ft garland", "Column pair", "Delivery") plus custom lines, discount, tax, deposit %, valid-until date, 1–3 options, and photos.
- **Customer:** a public quote page `/q/<token>` that shows the options with photos and a pick button, e-signs the agreement, then pays the deposit. Accepting creates the booking and holds the date.
- **Follow-ups:** reminders when a quote is viewed but not accepted (day 2 and day 5) and when it's about to expire. These reuse the automations runner and the `once()` guard.
- **AI:** the assistant drafts a quote from an inquiry ("10 ft organic garland, blush and gold, for June 14") using the business's catalog prices. It always goes out as a draft the owner reviews, never sent on its own.

### 2. Inquiry form with inspo photos

- A public "Request a quote" form: event type, date, venue, colors (color chips plus a free-text field), size, budget range, guest count, and up to 5 photos.
- It lands as a lead with photos attached (the uploads route needs an `inspo_photo` purpose) and opens a draft quote prefilled from the answers.
- Speed-to-lead auto-reply ("Got it, we'll send a quote within 24 hours") reuses `growth-auto`.

### 3. Date capacity instead of time slots

Decorators sell days, not 15-minute slots. A Saturday might fit 2 installs for a solo decorator or 4 for a team.

- Add `maxJobsPerDay` (and optionally max install hours per day) to the business settings. The public form and the quote-accept step check it, using the same advisory-lock pattern as daycare and rentals so the last open slot can't be sold twice.
- Blackout dates (vacations, already full).
- Install window on the booking: earliest and latest start, plus "must be done by" (the event start).

### 4. Install, takedown and the job sheet

- One booking with two visits: install and an optional takedown at a separate time (or the next morning). Model the takedown as a linked appointment with a `parentId` so both land on the route and calendar.
- A job sheet the crew sees: colors with hex codes, sizes, inspo photos, venue contact, load-in notes, parking, setup photos.
- "On the way", "Installed" (with photos) and "Taken down" steps that text the customer. These reuse the rental `rentalStep` pattern.

### 5. Materials list and order-by date

- Per catalog item, a recipe ("8 ft garland = 60 × 11" + 20 × 5" + 6 × 18""). The quote rolls up a shopping list by color and size.
- An order-by date (event date minus lead time) that shows on the dashboard and as an assistant reminder.
- Optional cost per item so the owner sees the margin on each quote.

### 6. Payments for events

- Non-refundable deposit wording plus a cancellation policy that keeps the deposit. Today `cancelBooking` refunds any amount above the cancellation fee. Add a `nonRefundableDeposit` setting so the deposit is kept.
- Final balance auto-charged N days before the event to the saved card, with a reminder first. This reuses auto-billing and card on file.
- Tips after the install (already supported on payments).

### 7. Balloon wording and website

- An industry entry: terms (decorator, install, event), a starter catalog (bouquet, 8 ft garland, 12 ft garland, arch, column pair, marquee number rental, delivery, takedown), site copy and AI rules (never promise helium float times, outdoor durability or exact color matches).
- A website "Request a quote" CTA instead of "Book now", with the gallery up top (it's a visual business).
- Mixed shop: fixed-price bouquets bookable directly, custom installs through quotes, backdrops and marquee letters through rentals.

## Build order

| Phase | What ships | Rough size | Unlocks | Status |
|---|---|---|---|---|
| 1 | Quotes (data, builder, public quote page, accept → deposit → booking, follow-ups) | 4–5 days | Balloons, junk removal, landscaping projects, painting, handyman | ✅ Done |
| 2 | Inquiry form with photos → lead → draft quote; AI quote drafting | 2 days | Faster quoting for every quote trade | ✅ Done |
| 3 | Jobs-per-day capacity, blackout dates, install window | 1–2 days | Balloons, photographers, event services | ✅ Done |
| 4 | Install plus linked takedown, job sheet, crew steps with photos | 2 days | Balloons, event setups | ✅ Done |
| 5 | Non-refundable deposits, balance auto-charge before the event | 1 day | All event businesses | ✅ Done |
| 6 | `balloons` industry entry, starter catalog, site copy; remove `comingSoon` | 1 day | Opens sign-up | ✅ Done |
| 7 | Materials recipes, shopping list, order-by reminders, margin per quote | 2–3 days | Nice-to-have; can follow launch | ✅ Done |

All seven phases shipped, plus phone bookings: staff can book a job (catalog items or custom lines, install window, takedown, deposit %, past the daily limit when they choose to) or a rental for a customer on a call, from **New job** and **New rental** on the calendar.

## Pricing fit

Balloon decorators fit the existing plans. Starter ($49) works for a solo decorator. Growth ($99) adds the AI receptionist and assistant, which matter here because inquiries arrive at all hours in DMs and texts. Quotes should be on every plan: a decorator who can't send a quote can't use the product. Add "quotes per month" as a metered limit if AI quote drafting turns out to be costly.

## Launch checklist

- [x] Phases 1–6 merged with tests (quote accept is idempotent; capacity can't oversell; deposit is kept on cancel when non-refundable)
- [x] `comingSoon` removed from `balloons` in `industries.ts`; onboarding badge gone
- [ ] Marketing landing page for balloon decor, linking to `/onboarding?industry=balloons`
- [ ] 3–5 decorators onboarded as design partners before announcing
