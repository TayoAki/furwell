# Fetch & Fluff — dog grooming booking app

React Native (Expo SDK 58, Expo Router) app for booking a dog grooming salon. Every screen and flow works out of the box in **demo mode**. Add an API URL and Stripe keys to go live.

The design comes from `docs/UI_SPEC.md`, which was measured from Mobbin references (Fresha booking and Rover add-pet). The tokens live in `src/theme/tokens.ts`.

## Run it

```bash
npm install
npx expo start          # press i (iOS simulator), a (Android), or scan the QR code with Expo Go
```

Sign in with any email. The demo code is **123456**. To test a card payment in demo mode, use `4242 4242 4242 4242`; `4000 0000 0000 0002` is declined.

## What's in the app

| Flow | Where |
|---|---|
| Email + one-time code sign-in, session kept in Keychain/Keystore | `src/app/sign-in.tsx` |
| Home: salon info, open/closed status, next visit, directions, call | `src/app/(tabs)/index.tsx` |
| Book: choose dogs → services (priced per dog size) → date/groomer/time → review & pay | `src/app/book/*` |
| Waitlist when a day is full | `src/components/WaitlistSheet.tsx` |
| Booking detail: add to calendar, directions, text/call salon, overview | `src/app/appointment/[id]/index.tsx` |
| Intake form for first visits (status "Action required" → "Confirmed") | `src/app/appointment/[id]/intake.tsx` |
| Reschedule (live availability) and cancel (late-fee rules) | `src/app/appointment/[id]/reschedule.tsx`, detail screen |
| Appointments: upcoming, past, cancelled, "Book again" | `src/app/(tabs)/appointments.tsx` |
| Dogs: add, edit, photo, temperament, health, remove | `src/app/(tabs)/dogs.tsx`, `src/app/dog/*` |
| Profile: edit details, saved cards, reminders, mode status, reset demo, sign out | `src/app/(tabs)/profile.tsx`, `src/app/payment-methods.tsx` |
| Local reminders the day before and 2 hours before (rescheduled/cancelled with the booking) | `src/services/device.ts` |

## Go live

### 1. Backend

`server/` is a working reference API. It implements every endpoint the app calls: auth codes, dogs, catalog, availability, appointments, the waitlist and Stripe.

```bash
cd server
cp .env.example .env        # add STRIPE_SECRET_KEY (sk_test_…)
npm install
npm start                   # http://localhost:4000 — sign-in codes print to this console
```

Then set the app's `.env` (copy `.env.example`):

```
EXPO_PUBLIC_API_URL=http://192.168.1.20:4000     # your computer's LAN IP when testing on a phone
EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_…
```

Restart `npx expo start`. Profile → App will show **Connected** and **Stripe payments on**.

If you have your own backend, implement the `Api` interface in `src/services/api/types.ts`. `http.ts` lists the REST paths. The app's other code doesn't need to change.

Before production, replace these parts of the reference server:
- **Email:** `/auth/start` logs the code to the console. Send it with Resend, Postmark or SES instead.
- **Storage:** `data.json` → your database.
- **Catalog:** `src/lib/catalog.ts` is shared by the app's demo and the server. Move services and prices into your database if staff need to edit them.
- **Waitlist:** entries are stored, but nobody is notified yet. Hook up SMS (Twilio) where the `TODO` is.
- **CORS:** lock `CORS_ORIGIN` down if you ship the web build.

### 2. Stripe

- **Payments:** PaymentSheet with a PaymentIntent. **The server computes the amount from its own catalog, never from what the app sends.** It uses CustomerSession, so cards are saved, shown and removed inside the sheet.
- **Confirmation:** after payment, `POST /appointments` checks that the PaymentIntent succeeded, that its amount matches, and that it belongs to this user.
- **Cancellations:** the paid amount minus the late fee is refunded automatically.
- **Webhooks:** run `stripe listen --forward-to localhost:4000/webhooks/stripe` and set `STRIPE_WEBHOOK_SECRET`.
- **Test cards:** `4242…` succeeds, `4000 0025 0000 3155` asks for 3-D Secure, `4000 0000 0000 9995` is declined.
- **Apple Pay / Google Pay:** set `EXPO_PUBLIC_APPLE_MERCHANT_ID`, then make a development build (they don't work in Expo Go).
- **Card scanning:** Apple's review requires card scanning, so add `NSCameraUsageDescription` under `ios.infoPlist` in `app.config.ts` before you submit.

### 3. Builds

```bash
npx eas-cli@latest build --profile development --platform ios   # dev build (Apple Pay, push, native modules)
npx eas-cli@latest build --profile production --platform all
```

Change `IOS_BUNDLE_ID` and `ANDROID_PACKAGE` in `.env`, and replace the app icon and splash in `assets/images/`.

## Works in Expo Go vs. needs a development build

| Feature | Expo Go | Dev build |
|---|---|---|
| All screens, demo mode, live API | ✅ | ✅ |
| Stripe PaymentSheet (cards) | ✅ | ✅ |
| Apple Pay / Google Pay | — | ✅ |
| Add to calendar (system sheet) | ✅ | ✅ |
| Local reminders | ✅ | ✅ |
| Photo picker | ✅ | ✅ |

## Checks

```bash
npm run typecheck && npm run lint
npm --prefix server run typecheck
npx expo export --platform ios --platform android     # proves the native bundles compile
```

`verify/` has screenshots from an automated walkthrough of every flow. The walkthrough ran on Expo's web target at 390×844 in demo mode, plus one booking in live mode against `server/`.

## Rebrand

Edit `src/theme/tokens.ts` (colors, fonts, radii) and the salon details in `src/lib/catalog.ts` (or serve them from `GET /catalog`).

## Running against Furwell (real data)

Set the business's booking-page slug and the app talks to the Furwell API instead of demo data:

```
EXPO_PUBLIC_FURWELL_BUSINESS=bubbles-bows          # the slug in https://<web>/b/<slug>
EXPO_PUBLIC_API_URL=https://api-production-0cac27ea.up.railway.app   # optional; this is the default
EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_…        # card payments with PaymentSheet (needs a dev build)
```

Each business gets its own white-label build (name, icon, bundle id in `app.config.ts`). Groomers and staff use
Business mode inside the same app (Profile → Business mode).
