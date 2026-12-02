import Stripe from "stripe";
import { eq } from "drizzle-orm";
import type { Deps } from "../context.ts";
import { platformSettings } from "../db/schema.ts";
import { PAID_TIERS, PLANS, type PaidTier } from "../lib/plans.ts";

/**
 * Everything the server can set up by itself once a key is added, so the only manual step is pasting keys:
 *  - Stripe: the Furwell plan price and both webhook endpoints (platform + Connect), with their signing secrets saved.
 *  - Composio: an auth config per app (Composio-managed sign-in) when COMPOSIO_AUTH_CONFIGS isn't given.
 *  - Twilio, Resend: the keys are checked so mistakes show up on the setup page instead of as silent failures.
 * Runs at startup and on demand. Never throws.
 */

export type CheckState = "ready" | "missing" | "error" | "action";
export interface Check { id: string; name: string; keys: string[]; service: "api" | "web"; unlocks: string; state: CheckState; detail: string; optional?: boolean }

const results = new Map<string, Check>();
/** Stripe webhook signing secrets created here, read by the payments client on every webhook. */
export const stripeSecrets: string[] = [];

export async function getSetting<T>(deps: Deps, key: string): Promise<T | null> {
  const [row] = await deps.db.select().from(platformSettings).where(eq(platformSettings.key, key));
  return (row?.value as T) ?? null;
}
export async function putSetting(deps: Deps, key: string, value: unknown) {
  await deps.db.insert(platformSettings).values({ key, value }).onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } });
}

const set = (c: Check) => results.set(c.id, c);
const has = (env: NodeJS.ProcessEnv, ...k: string[]) => k.every((x) => !!env[x]);
const isPublicUrl = (u: string) => /^https:\/\//.test(u) && !/localhost|127\.0\.0\.1/.test(u);

/** Loads secrets saved by an earlier run so webhooks verify from the first request. */
export async function loadSaved(deps: Deps) {
  const hooks = await getSetting<Record<string, { id: string; secret: string }>>(deps, "stripe.webhooks").catch(() => null);
  for (const h of Object.values(hooks ?? {})) if (h.secret && !stripeSecrets.includes(h.secret)) stripeSecrets.push(h.secret);
  const prices = await getSetting<Partial<Record<PaidTier, string>>>(deps, "stripe.prices").catch(() => null);
  if (prices) deps.config.subscriptionPrices = { ...prices, ...deps.config.subscriptionPrices };
}

async function stripeSetup(deps: Deps, env: NodeJS.ProcessEnv) {
  const base = { id: "stripe", name: "Stripe", keys: ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY"], service: "api" as const, unlocks: "Card payments, deposits, saved cards, yard-plan auto-billing, payouts to businesses, and Furwell subscriptions (Starter $49, Growth $99, Pro $149, created for you)." };
  if (!env.STRIPE_SECRET_KEY) return set({ ...base, state: "missing", detail: "Add your secret and publishable keys from Stripe → Developers → API keys." });
  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  const notes: string[] = [];
  try {
    await stripe.balance.retrieve();
  } catch (e) {
    return set({ ...base, state: "error", detail: `Stripe rejected the secret key: ${e instanceof Error ? e.message : e}` });
  }
  // The plan prices (Starter, Growth, Pro, Bakers): env wins; otherwise find or create each by lookup key (furwell_<tier>_monthly).
  const prices: Partial<Record<PaidTier, string>> = {};
  for (const t of PAID_TIERS) {
    const fromEnv = env[`STRIPE_PRICE_${t.toUpperCase()}`];
    if (fromEnv) { prices[t] = fromEnv; continue; }
    try {
      const key = `furwell_${t}_monthly`;
      const found = (await stripe.prices.list({ lookup_keys: [key], active: true, limit: 1 })).data[0];
      const price = found ?? (await stripe.prices.create({
        currency: "usd", unit_amount: PLANS[t].price, recurring: { interval: "month" }, lookup_key: key,
        product_data: { name: `Furwell ${PLANS[t].name}`, metadata: { furwell: "plan", tier: t } },
      }));
      prices[t] = price.id;
      if (!found) notes.push(`Created the ${PLANS[t].name} plan at $${(PLANS[t].price / 100).toFixed(0)}/month.`);
    } catch (e) { notes.push(`Couldn't set up the ${PLANS[t].name} price: ${e instanceof Error ? e.message : e}`); }
  }
  deps.config.subscriptionPrices = prices;
  if (prices.growth && !env.STRIPE_SUBSCRIPTION_PRICE_ID) deps.config.subscriptionPriceId = prices.growth;
  await putSetting(deps, "stripe.prices", prices);
  // Webhooks: one for the platform, one for Connect accounts. Skipped when you set STRIPE_WEBHOOK_SECRET yourself.
  const url = `${deps.config.apiUrl.replace(/\/$/, "")}/webhooks/stripe`;
  if (env.STRIPE_WEBHOOK_SECRET) notes.push("Using your STRIPE_WEBHOOK_SECRET.");
  else if (!isPublicUrl(url)) notes.push("Webhooks are set up once the API has a public https URL.");
  else {
    try {
      const saved = (await getSetting<Record<string, { id: string; secret: string }>>(deps, "stripe.webhooks")) ?? {};
      const live = new Set((await stripe.webhookEndpoints.list({ limit: 100 })).data.filter((w) => w.url === url && w.status === "enabled").map((w) => w.id));
      const want = {
        platform: { connect: false, events: ["payment_intent.succeeded", "checkout.session.completed", "customer.subscription.updated", "customer.subscription.deleted"] },
        connect: { connect: true, events: ["account.updated"] },
      } as const;
      for (const [kind, w] of Object.entries(want)) {
        if (saved[kind] && live.has(saved[kind].id)) continue;
        const made = await stripe.webhookEndpoints.create({ url, connect: w.connect, enabled_events: [...w.events] as Stripe.WebhookEndpointCreateParams.EnabledEvent[], description: `Furwell ${kind}` });
        saved[kind] = { id: made.id, secret: made.secret! };
        notes.push(`Created the ${kind} webhook.`);
      }
      await putSetting(deps, "stripe.webhooks", saved);
      for (const h of Object.values(saved)) if (!stripeSecrets.includes(h.secret)) stripeSecrets.push(h.secret);
    } catch (e) { notes.push(`Couldn't set up webhooks: ${e instanceof Error ? e.message : e}`); }
  }
  const missingPub = !env.STRIPE_PUBLISHABLE_KEY;
  if (missingPub) notes.push("Add STRIPE_PUBLISHABLE_KEY too, so the card form can load.");
  const failed = notes.some((n) => n.startsWith("Couldn't"));
  set({ ...base, state: failed ? "error" : missingPub ? "action" : "ready", detail: notes.join(" ") || "Ready." });
}

async function composioSetup(deps: Deps, env: NodeJS.ProcessEnv) {
  const base = { id: "composio", name: "Composio (connected apps)", keys: ["COMPOSIO_API_KEY"], service: "api" as const, unlocks: "QuickBooks, Gmail, Google Calendar, Google Business Profile, Instagram, Facebook, Outlook, Mailchimp, Slack and Drive for each business and the AI assistant." };
  if (!deps.composio) return set({ ...base, state: "missing", detail: "Add your API key from Composio → Settings → API keys." });
  if (env.COMPOSIO_AUTH_CONFIGS || !deps.composio.ensureAuthConfigs) return set({ ...base, state: "ready", detail: `Apps available: ${deps.composio.toolkits.join(", ") || "none"}.` });
  try {
    const r = await deps.composio.ensureAuthConfigs();
    await putSetting(deps, "composio.authConfigs", r.configs);
    const bad = Object.keys(r.errors);
    set({ ...base, state: Object.keys(r.configs).length ? "ready" : "error", detail: `Apps available: ${Object.keys(r.configs).join(", ") || "none"}.${bad.length ? ` Not available yet: ${bad.join(", ")} (${Object.values(r.errors)[0]}).` : ""}` });
  } catch (e) { set({ ...base, state: "error", detail: e instanceof Error ? e.message : String(e) }); }
}

async function twilioSetup(deps: Deps, env: NodeJS.ProcessEnv) {
  const base = { id: "twilio", name: "Twilio (texts and calls)", keys: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_MESSAGING_SERVICE_SID"], service: "api" as const, unlocks: "Text reminders, two-way inbox, instant lead replies, on-my-way texts, a phone number per business, missed-call text-back, sign-in codes by text." };
  if (!deps.phones) return set({ ...base, state: "missing", detail: "Add your Account SID and Auth Token from the Twilio console." });
  const a = await deps.phones.account();
  if (!a.ok) return set({ ...base, state: "error", detail: a.error ?? "Twilio rejected the keys." });
  const ms = !!env.TWILIO_MESSAGING_SERVICE_SID;
  set({ ...base, state: ms ? "ready" : "action", detail: ms
    ? `Connected to ${a.name}. Businesses can get a number in Settings; new numbers join your messaging service.`
    : `Connected to ${a.name}. Businesses can get a number in Settings. US carriers block business texts until you register for A2P 10DLC: create a messaging service in Twilio, register your brand and campaign there, then add TWILIO_MESSAGING_SERVICE_SID.` });
}

async function resendSetup(_deps: Deps, env: NodeJS.ProcessEnv) {
  const base = { id: "email", name: "Resend (email)", keys: ["RESEND_API_KEY", "EMAIL_FROM"], service: "api" as const, unlocks: "Sign-in codes, receipts, invoices, follow-ups and owner alerts by email." };
  if (!env.RESEND_API_KEY) return set({ ...base, state: "missing", detail: "Add an API key from Resend → API keys, and EMAIL_FROM like Furwell <hello@yourdomain.com>." });
  try {
    const res = await fetch("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) return set({ ...base, state: "error", detail: `Resend rejected the key: ${j.message ?? res.status}` });
    const from = (env.EMAIL_FROM ?? "").match(/@([^>\s]+)/)?.[1]?.toLowerCase();
    const domains: { name: string; status: string }[] = j.data ?? [];
    const d = from ? domains.find((x) => x.name.toLowerCase() === from) : undefined;
    if (!from) return set({ ...base, state: "action", detail: "Set EMAIL_FROM to an address on a domain you've verified in Resend." });
    if (!d) return set({ ...base, state: "action", detail: `Add ${from} in Resend → Domains and the DNS records it shows.` });
    set({ ...base, state: d.status === "verified" ? "ready" : "action", detail: d.status === "verified" ? `Sending from ${env.EMAIL_FROM}.` : `${from} is ${d.status} in Resend; finish its DNS records.` });
  } catch (e) { set({ ...base, state: "error", detail: e instanceof Error ? e.message : String(e) }); }
}

function simpleChecks(deps: Deps, env: NodeJS.ProcessEnv) {
  const simple: (Omit<Check, "state" | "detail"> & { ok: boolean; ready: string; missing: string })[] = [
    { id: "ai", name: "AI (OpenRouter or Anthropic)", keys: ["OPENROUTER_API_KEY"], service: "api", unlocks: "AI assistant, AI receptionist, autopilot, website copy.", ok: !!deps.ai, ready: "Ready.", missing: "Add OPENROUTER_API_KEY (or ANTHROPIC_API_KEY)." },
    { id: "storage", name: "Photo storage", keys: ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "S3_ENDPOINT"], service: "api", unlocks: "Pet photos, proof-of-service photos, site photos, vaccine records.", ok: has(env, "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"), ready: "Ready.", missing: "Add a Railway bucket (or any S3) and its keys." },
    { id: "maps", name: "Mapbox (maps and drive times)", keys: ["MAPBOX_TOKEN"], service: "api", unlocks: "Real addresses, drive times and route maps. Without it, Furwell estimates.", ok: !!env.MAPBOX_TOKEN, ready: "Ready.", missing: "Add a Mapbox public token (pk.…).", optional: true },
    { id: "domains", name: "Custom domains", keys: ["RAILWAY_API_TOKEN"], service: "api", unlocks: "Businesses using their own domain for their site.", ok: !!deps.domains, ready: "Ready.", missing: "Add a Railway account token (Account → Tokens).", optional: true },
    { id: "push", name: "Expo push", keys: ["EXPO_ACCESS_TOKEN"], service: "api", unlocks: "Push notifications are on without it; a token adds security once you publish the app.", ok: true, ready: env.EXPO_ACCESS_TOKEN ? "Ready." : "Working (token optional).", missing: "", optional: true },
  ];
  for (const s of simple) set({ id: s.id, name: s.name, keys: s.keys, service: s.service, unlocks: s.unlocks, optional: s.optional, state: s.ok ? "ready" : "missing", detail: s.ok ? s.ready : s.missing });
}

let running: Promise<void> | null = null;
export function runSetup(deps: Deps, env = process.env) {
  running ??= (async () => {
    simpleChecks(deps, env);
    await Promise.all([stripeSetup(deps, env), composioSetup(deps, env), twilioSetup(deps, env), resendSetup(deps, env)].map((p) => p.catch((e) => console.error("[setup]", e))));
    for (const c of results.values()) if (c.state !== "missing" || !c.optional) console.log(`[setup] ${c.name}: ${c.state}${c.detail ? ` · ${c.detail}` : ""}`);
  })().finally(() => { running = null; });
  return running;
}

const ORDER = ["stripe", "twilio", "email", "composio", "ai", "storage", "maps", "domains", "push"];
export const setupStatus = () => [...results.values()].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
