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
  merchantDisplayName: process.env.EXPO_PUBLIC_MERCHANT_NAME ?? "Furwell",
  merchantIdentifier: process.env.EXPO_PUBLIC_APPLE_MERCHANT_ID ?? "",
  demoOtp: "123456",
};

/**
 * The Stripe publishable key can live only on the API (STRIPE_PUBLISHABLE_KEY): fetched once at launch, before the
 * app renders, when it isn't baked in at build time. Gives up after 3 seconds so a slow network never blocks launch.
 */
export async function loadRemoteConfig() {
  if (config.stripePublishableKey || !(apiUrl || businessSlug)) return;
  const base = (process.env.EXPO_PUBLIC_FURWELL_API_URL || apiUrl || "https://api-production-0cac27ea.up.railway.app").replace(/\/+$/, "");
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3000);
    const r = await fetch(`${base}/public/config`, { signal: ctl.signal });
    clearTimeout(t);
    const j = r.ok ? await r.json() : null;
    if (j?.stripePublishableKey) { config.stripePublishableKey = j.stripePublishableKey; config.stripeEnabled = true; }
  } catch { /* stay in demo card mode */ }
}
