# Releasing the Furwell app to TestFlight and Google Play

The app is one build for both customers and field techs (business mode). Builds point at the live API
(`EXPO_PUBLIC_FURWELL_API_URL` in `eas.json`). The Stripe publishable key is read from the API at launch, so it only
needs setting on the API service.

Business mode (schedule, routes, time clock, assistant) works for every business in the shared app. The customer
side connects to one business, so for a business's own branded customer app add `EXPO_PUBLIC_FURWELL_BUSINESS=<their
booking slug>` to that build's env (and its own name, icon and bundle id). Without it, the customer side runs on demo
data, and customers use the web booking page and /account instead.

## One-time setup (needs your accounts)

1. **Expo:** `npm i -g eas-cli`, then `eas login` and `eas init` in `apps/mobile`. Put the project id it prints in
   `EAS_PROJECT_ID` (and your Expo username in `EXPO_OWNER`), or let `eas init` write it.
2. **Apple** (Apple Developer Program, $99/year): create the app in App Store Connect with bundle id
   `app.furwell.mobile` and put its numeric Apple ID in `eas.json` → `submit.production.ios.ascAppId`.
3. **Google** (Play Console, $25 once): create the app with package `app.furwell.mobile`, make a service account with
   release access, and save its JSON key as `apps/mobile/google-play-service-account.json` (it's gitignored; never commit it).
4. **Optional:** `EXPO_PUBLIC_APPLE_MERCHANT_ID` in EAS env (`eas env:create`) for Apple Pay.

## Each release

```bash
cd apps/mobile
eas build --platform all --profile production
eas submit --platform ios --profile production      # → TestFlight
eas submit --platform android --profile production  # → Play internal testing track
```

Add testers in TestFlight (up to 10,000 by email) and in Play Console → Internal testing. Promote to the public
stores from there once you've checked it on real phones. Store listings need screenshots (use the ones in
`apps/site/public/shots`), a privacy policy URL and a support URL.
