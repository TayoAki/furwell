import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createDb } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { consoleNotifier } from "./lib/notify.ts";
import { fakePayments, stripePayments } from "./lib/payments.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
if (process.env.MIGRATE_ON_START !== "false") await runMigrations(url);

const live = !!process.env.STRIPE_SECRET_KEY;
const app = createApp({
  db: createDb(url),
  payments: live ? stripePayments(process.env.STRIPE_SECRET_KEY!, process.env.STRIPE_WEBHOOK_SECRET ?? "") : fakePayments(),
  notify: consoleNotifier(),
  config: {
    webUrl: process.env.WEB_URL ?? "http://localhost:3000",
    exposeDevCodes: process.env.EXPOSE_DEV_CODES === "true",
    marketplaceFee: { pct: Number(process.env.MARKETPLACE_FEE_PCT ?? 5), fixed: Number(process.env.MARKETPLACE_FEE_FIXED_CENTS ?? 0) },
    subscriptionPriceId: process.env.STRIPE_SUBSCRIPTION_PRICE_ID ?? "",
    trialDays: Number(process.env.TRIAL_DAYS ?? 14),
  },
});

const port = Number(process.env.PORT ?? 4000);
serve({ fetch: app.fetch, port }, () => console.log(`Furwell API on :${port} (payments: ${live ? "stripe" : "fake"})`));
