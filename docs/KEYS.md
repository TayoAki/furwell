# Keys: the only setup left

Add these to the **api** service's Variables in Railway (project "furwell"). Railway restarts the API, and on start
it does the one-time setup itself. Check progress at **/setup** on the web app (sign in first).

| Service | Variables | Where to get them | What Furwell sets up for you |
|---|---|---|---|
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` | Stripe → Developers → API keys | Both webhooks (platform + Connect) with their secrets saved, and the three plan prices (Starter $49, Growth $99, Pro $149, from `apps/api/src/lib/plans.ts`; or set `STRIPE_PRICE_STARTER` / `_GROWTH` / `_PRO` to use your own). The web and mobile apps read the publishable key from the API. Turn on Stripe's customer portal (Settings → Billing → Customer portal) so "Billing and invoices" works. |
| Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Twilio console home | Businesses buy a local number in Settings with one click; Furwell wires its texts and calls to the inbox and missed-call text-back. |
| Twilio (after A2P approval) | `TWILIO_MESSAGING_SERVICE_SID` | Twilio → Messaging → Services | New numbers join the service automatically. Platform texts (sign-in, alerts) go through it. |
| Resend | `RESEND_API_KEY`, `EMAIL_FROM` | Resend → API keys; EMAIL_FROM like `Furwell <hello@furwell.app>` | The setup page tells you if the sending domain still needs DNS records. |
| Composio | `COMPOSIO_API_KEY` | Composio → Settings → API keys | An auth config per app (Composio-managed sign-in), so QuickBooks, Gmail, Calendar, Instagram and the rest show up under Connected apps. |
| Custom domains | `RAILWAY_API_TOKEN` | Railway → Account → Tokens | Already wired; `SITE_DOMAINS_SERVICE_ID` and port are set. |
| Mapbox (optional) | `MAPBOX_TOKEN` (a `pk.` public token) | Mapbox → Tokens | Real geocoding, drive times and map tiles on web. |
| Expo (optional) | `EXPO_ACCESS_TOKEN` | expo.dev → Access tokens | Signed push requests. Push works without it. |

Already set: database, photo storage (Railway bucket), AI (OpenRouter), web/API URLs, and `SECRETS_KEY` (encrypts
businesses' own AI keys; don't change it, or saved keys stop working and businesses must re-enter them).

## Four things that are approvals, not keys

1. **Stripe Connect:** Stripe → Connect → Get started (Express accounts), once. Businesses then onboard themselves from Settings.
2. **A2P 10DLC (US texting):** in Twilio, register each business as a **Low Volume Standard** brand with a
   **Low-Volume Mixed** campaign ($19.50 once, then $1.50/month). The plan margins assume this, not the $10/month
   Standard campaign. Takes 1–3 weeks.
   Until it's approved, carriers may block texts; email keeps working.
3. **Email domain:** add the DNS records Resend shows for your sending domain.
4. **App stores:** Apple Developer and Google Play accounts. Steps in `apps/mobile/docs/STORE_RELEASE.md`.
