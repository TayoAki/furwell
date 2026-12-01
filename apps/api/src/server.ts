import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createDb } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { envGeo } from "./lib/geo.ts";
import { startScheduler } from "./services/automations.ts";
import { envAi } from "./lib/ai.ts";
import { expoPusher } from "./lib/push.ts";
import { envComposio } from "./lib/composio.ts";
import { envDomains, fakeDomains } from "./lib/domains.ts";
import { envNotifier } from "./lib/notify.ts";
import { s3Storage } from "./lib/storage.ts";
import { fakePayments, stripePayments } from "./lib/payments.ts";
import { envPhones, fakePhones } from "./lib/twilio.ts";
import { loadSaved, runSetup, stripeSecrets } from "./services/setup.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
if (process.env.MIGRATE_ON_START !== "false") await runMigrations(url);

const live = !!process.env.STRIPE_SECRET_KEY;
const deps = {
  db: createDb(url),
  payments: live ? stripePayments(process.env.STRIPE_SECRET_KEY!, () => [process.env.STRIPE_WEBHOOK_SECRET ?? "", ...stripeSecrets]) : fakePayments(),
  notify: envNotifier(),
  storage: s3Storage(),
  geo: envGeo(),
  push: expoPusher(),
  composio: envComposio(),
  phones: envPhones() ?? (process.env.FAKE_PHONES === "1" && process.env.NODE_ENV !== "production" ? fakePhones() : undefined),
  // FAKE_DOMAINS=1 is for local demos only: domains attach instantly and never go live.
  domains: envDomains() ?? (process.env.FAKE_DOMAINS === "1" && process.env.NODE_ENV !== "production" ? fakeDomains() : undefined),
  ai: envAi(),
  config: {
    webUrl: process.env.WEB_URL ?? "http://localhost:3000",
    apiUrl: process.env.API_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${process.env.PORT ?? 4000}`),
    exposeDevCodes: process.env.EXPOSE_DEV_CODES === "true",
    marketplaceFee: { pct: Number(process.env.MARKETPLACE_FEE_PCT ?? 5), fixed: Number(process.env.MARKETPLACE_FEE_FIXED_CENTS ?? 0) },
    subscriptionPriceId: process.env.STRIPE_SUBSCRIPTION_PRICE_ID ?? "",
    trialDays: Number(process.env.TRIAL_DAYS ?? 14),
  },
} satisfies Parameters<typeof createApp>[0];
const app = createApp(deps);
await loadSaved(deps).catch((e) => console.error("[setup] load", e));
startScheduler(deps);
// One-time setup for any keys that were just added (Stripe price + webhooks, Composio apps), then key checks.
setTimeout(() => runSetup(deps), 3_000);

const port = Number(process.env.PORT ?? 4000);
serve({ fetch: app.fetch, port }, () => console.log(`Furwell API on :${port} (payments: ${live ? "stripe" : "fake"}, maps: ${process.env.MAPBOX_TOKEN ? "mapbox" : "estimates"}, ai: ${process.env.ANTHROPIC_API_KEY ? "anthropic" : process.env.OPENROUTER_API_KEY ? "openrouter" : "off"}, apps: ${process.env.COMPOSIO_API_KEY ? "composio" : "off"})`));
