# Furwell (codename)

All-in-one platform for pet businesses (mobile groomers, salons, boarding and daycare), plus a customer marketplace. One codebase:

| Package | What it is | Status |
|---|---|---|
| `packages/core` | Scheduling, boarding/daycare capacity, pricing, timezones (shared by API, web and mobile) | ✅ Phase 1 |
| `apps/api` | TypeScript API (Hono + Drizzle + Postgres), runs on Railway | ✅ Phase 1 backend |
| `apps/web` | Owner dashboard, booking pages, web marketplace (Next.js) | Next |
| `apps/mobile` | Expo app: customer mode + business mode | Next (from the existing booking app) |

## Run locally

```bash
npm install
cp apps/api/.env.example apps/api/.env        # point DATABASE_URL at a Postgres 16
npm run dev:api                                # migrates, then serves on :4000
npm test                                       # core unit tests + API integration tests (needs Postgres)
```

Sign-in codes print to the API console (and come back in the response when `EXPOSE_DEV_CODES=true`). Without Stripe keys, payments use a built-in fake, so every flow still works.

## What Phase 1 covers

- **Accounts:** email + one-time code sign-in, 60-day sessions, a profile, and team invites that are accepted when the invitee signs in.
- **Multi-business setup:** a sign-up creates the business, its owner, a first location (or van base), the owner as a groomer with default hours, a starter catalog and kennels.
- **Roles:** owner, manager, front desk and staff. Groomers see only their own grooming visits. Every business-scoped route returns 404 to non-members, so one business can't probe for another's data.
- **Team:** weekly hours with breaks, time off, which services each groomer does, bookable-online flags and commission %.
- **Catalog:** grooming, boarding and daycare services priced by pet size (small/medium/large/giant), add-ons, clean-up buffers, kennels and runs with size limits, and a daycare capacity.
- **Clients and pets:** search, notes, tags, vaccines, behavior flags, grooming and medical notes, visit history.
- **Scheduling:**
  - Grooming slots respect each groomer's hours, breaks, time off, existing bookings and buffers, plus lead time, the booking window and the business's timezone (including daylight saving).
  - Boarding assigns a free kennel that fits the pets for the whole stay, and same-day turnover is allowed.
  - Daycare enforces the daily capacity.
- **Double-booking is impossible:** Postgres exclusion constraints block it for groomers and kennels, and an advisory lock blocks daycare oversells. Concurrent bookings are tested.
- **Booking:**
  - Staff bookings from the dashboard.
  - Customer bookings through a business's own link or through the marketplace. Only marketplace bookings carry the platform fee.
  - Customers can reschedule and cancel. Late cancellations keep the fee and refund the rest automatically.
- **The day:** confirmed → checked in → in progress → ready → completed (or no-show), with only valid moves allowed.
- **Payments:**
  - Stripe Connect Express onboarding, and PaymentIntents as destination charges with the platform fee.
  - Deposits, idempotent payment recording, and refunds.
  - Stripe Billing Checkout for the business's subscription.
  - A signed, idempotent webhook.
- **Marketplace:** opt-in listing, search by text, care type and distance, business pages with staff and services, and reviews after completed visits (rating rolled up on the business).
- **Reports:** bookings by status and care type, collected revenue and fees, top services, new clients, and per-groomer totals.

## Deploy to Railway

1. Create a project with a **Postgres** service and a service from this repo. `Railway service settings (see README)` sets the start command and health check.
2. On the API service, set `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `WEB_URL`, `CORS_ORIGINS`, `EXPOSE_DEV_CODES=false`, and the Stripe keys.
3. Migrations run on boot (`MIGRATE_ON_START=true`).
4. Add a Stripe webhook to `https://<api>/webhooks/stripe` for: `payment_intent.succeeded`, `account.updated`, `checkout.session.completed` and `customer.subscription.*`. Enable "Listen to events on Connected accounts".

## Before production

- **Email:** replace `consoleNotifier` with Resend or Postmark for email and Twilio for SMS (`apps/api/src/lib/notify.ts`).
- **Rate limiting:** add it on `/auth/*`, for example with Railway's edge or a Redis limiter.
- **Photo uploads:** use a Railway bucket (S3-compatible) with signed upload URLs. Pets already have `photoUrl`.
