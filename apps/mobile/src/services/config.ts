/**
 * Runtime configuration from EXPO_PUBLIC_* env vars (see .env.example).
 *
 * - No EXPO_PUBLIC_API_URL      → demo mode: data lives on the device, sign-in code is 123456.
 * - EXPO_PUBLIC_API_URL set     → live mode: every call goes to your REST API (server/ is a reference).
 * - EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY set (with an API URL) → card payments use Stripe PaymentSheet.
 *   Without it, "Pay now" uses the in-app demo card form and nothing is charged.
 */
const apiUrl = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
/** Furwell: set the business's booking slug to run this app against the Furwell API (white-label per business). */
const businessSlug = process.env.EXPO_PUBLIC_FURWELL_BUSINESS ?? "";
const stripeKey = process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";

export const config = {
  apiUrl,
  mode: apiUrl ? ("live" as const) : ("demo" as const),
  /** "furwell" when EXPO_PUBLIC_FURWELL_BUSINESS is set (uses EXPO_PUBLIC_API_URL or the Furwell API). */
  backend: businessSlug ? ("furwell" as const) : apiUrl ? ("reference" as const) : ("demo" as const),
  businessSlug,
  stripePublishableKey: stripeKey,
  stripeEnabled: Boolean(stripeKey && (apiUrl || businessSlug)),
  merchantDisplayName: process.env.EXPO_PUBLIC_MERCHANT_NAME ?? "Fetch & Fluff Grooming",
  merchantIdentifier: process.env.EXPO_PUBLIC_APPLE_MERCHANT_ID ?? "",
  demoOtp: "123456",
};
