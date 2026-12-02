import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { PACKS, PAID_TIERS, publicPacks, publicPlans, tiersFor, type PackKey, type PaidTier } from "../lib/plans.ts";
import { addCredits, plan, usageOf } from "../services/usage.ts";
import { Hono } from "hono";
import { confirmCardLink } from "../services/checkout.ts";
import type { Deps, Env } from "../context.ts";
import { businesses, invoices, staff, webhookEvents } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError } from "../lib/http.ts";

const tierOf = (x: unknown): PaidTier | null => (PAID_TIERS.includes(x as PaidTier) ? (x as PaidTier) : null);
import { recordPayment } from "../services/booking.ts";

export function billingRoutes(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  const web = deps.config.webUrl.replace(/\/$/, "");

  const biz = new Hono<Env>();
  biz.use("*", authed(deps), member(deps), can("billing.manage"));

  /** Stripe Connect: create the business's Express account (once) and return an onboarding link. */
  biz.post("/connect", async (c) => {
    const b = c.get("business");
    let accountId = b.stripeAccountId;
    if (!accountId) {
      accountId = (await deps.payments.createConnectedAccount({ email: b.email ?? c.get("user").email, businessName: b.name, country: b.country })).accountId;
      await db.update(businesses).set({ stripeAccountId: accountId }).where(eq(businesses.id, b.id));
    }
    const link = await deps.payments.onboardingLink(accountId, `${web}/dashboard/${b.id}/settings/payments?done=1`, `${web}/dashboard/${b.id}/settings/payments?refresh=1`);
    return c.json({ url: link.url, accountId });
  });

  biz.get("/status", async (c) => {
    const b = c.get("business");
    let chargesEnabled = b.chargesEnabled;
    if (b.stripeAccountId) {
      const s = await deps.payments.accountStatus(b.stripeAccountId);
      chargesEnabled = s.chargesEnabled;
      if (chargesEnabled !== b.chargesEnabled) await db.update(businesses).set({ chargesEnabled }).where(eq(businesses.id, b.id));
    }
    return c.json({ connected: !!b.stripeAccountId, chargesEnabled, plan: b.plan, subscriptionStatus: b.subscriptionStatus, trialEndsAt: b.trialEndsAt, paymentsLive: deps.payments.live });
  });

  /** The plan page: current plan, this month's usage, team size, and every tier to compare. */
  biz.get("/plan", async (c) => {
    const b = c.get("business");
    const p = plan(deps, b);
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(staff).where(and(eq(staff.businessId, b.id), eq(staff.active, true)));
    return c.json({
      plan: { key: p.key, name: p.name, price: p.price, staff: p.staff, locations: p.locations, features: p.features },
      tier: PAID_TIERS.includes(b.plan as PaidTier) ? b.plan : null, subscriptionStatus: b.subscriptionStatus, trialEndsAt: b.trialEndsAt,
      usage: [...(await usageOf(deps, b)), { meter: "staff", label: "Team members", used: n?.n ?? 0, limit: p.staff }],
      plans: publicPlans(b.industry), packs: publicPacks(), canManage: !!b.stripeSubscriptionId, paymentsLive: deps.payments.live,
    });
  });

  /**
   * Choose a plan. No subscription yet → Stripe Checkout. Already subscribed → switch the price (prorated).
   * Without Stripe keys (demo/tests) the plan just changes.
   */
  biz.post("/subscribe", async (c) => {
    const p = await body(c, z.object({ tier: z.enum(PAID_TIERS).default("growth") }));
    const b = c.get("business");
    if (!tiersFor(b.industry).includes(p.tier)) throw new HttpError(400, p.tier === "baker" ? "The Bakers plan is for bakeries." : "That plan isn't offered for your business.", "bad_tier");
    if (!deps.payments.live) {
      await db.update(businesses).set({ plan: p.tier, subscriptionStatus: "active" }).where(eq(businesses.id, b.id));
      return c.json({ url: `${web}/dashboard/${b.id}/settings?plan=${p.tier}`, plan: p.tier });
    }
    const priceId = deps.config.subscriptionPrices?.[p.tier] ?? (p.tier === "growth" ? deps.config.subscriptionPriceId : "");
    if (!priceId) throw new HttpError(503, "Plans aren't set up in Stripe yet. Add STRIPE_SECRET_KEY and restart the API.", "config");
    if (b.stripeSubscriptionId && ["active", "trialing", "past_due"].includes(b.subscriptionStatus)) {
      await deps.payments.changeSubscription(b.stripeSubscriptionId, priceId, p.tier);
      await db.update(businesses).set({ plan: p.tier }).where(eq(businesses.id, b.id));
      return c.json({ url: `${web}/dashboard/${b.id}/settings?plan=${p.tier}`, plan: p.tier });
    }
    const s = await deps.payments.subscriptionCheckout({
      customerEmail: b.email ?? c.get("user").email,
      customerId: b.stripeCustomerId,
      priceId,
      tier: p.tier,
      businessId: b.id,
      successUrl: `${web}/dashboard/${b.id}/settings?subscribed=${p.tier}`,
      cancelUrl: `${web}/dashboard/${b.id}/settings`,
    });
    return c.json({ url: s.url });
  });

  /** Buy a usage pack. Live: Stripe Checkout, credited by the webhook. Without Stripe keys: credited at once. */
  biz.post("/packs", async (c) => {
    const p = await body(c, z.object({ pack: z.enum(Object.keys(PACKS) as [PackKey, ...PackKey[]]) }));
    const b = c.get("business");
    const pack = PACKS[p.pack];
    if (!deps.payments.live) {
      await addCredits(deps, b.id, pack.meter, pack.amount);
      return c.json({ credited: pack.amount, url: `${web}/dashboard/${b.id}/settings?pack=${p.pack}#plan` });
    }
    const s = await deps.payments.packCheckout({
      customerEmail: b.email ?? c.get("user").email, customerId: b.stripeCustomerId, businessId: b.id, pack: p.pack, name: pack.label, amount: pack.price,
      successUrl: `${web}/dashboard/${b.id}/settings?pack=${p.pack}#plan`, cancelUrl: `${web}/dashboard/${b.id}/settings#plan`,
    });
    return c.json({ url: s.url });
  });

  /** Stripe's billing portal: card, invoices, cancel. */
  biz.post("/portal", async (c) => {
    const b = c.get("business");
    if (!b.stripeCustomerId) throw new HttpError(409, "Choose a plan first.", "no_subscription");
    return c.json(await deps.payments.billingPortal(b.stripeCustomerId, `${web}/dashboard/${b.id}/settings`));
  });

  r.route("/businesses/:businessId/billing", biz);
  r.get("/public/plans", (c) => { c.header("Cache-Control", "public, max-age=300"); return c.json({ plans: publicPlans() }); });

  /** Stripe webhooks (platform + Connect). Point both endpoints at POST /webhooks/stripe. */
  r.post("/webhooks/stripe", async (c) => {
    const raw = Buffer.from(await c.req.arrayBuffer());
    let event;
    try {
      event = deps.payments.parseWebhook(raw, c.req.header("stripe-signature") ?? "");
    } catch {
      throw new HttpError(400, "Invalid signature.", "bad_signature");
    }
    const fresh = await db.insert(webhookEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning();
    if (!fresh.length) return c.json({ received: true, duplicate: true });

    switch (event.type) {
      case "payment_intent.succeeded": {
        const apptId = event.data.object.metadata?.appointmentId;
        if (apptId) await recordPayment(deps, apptId);
        // Invoices paid by link or card reader: recorded here even if the customer closed the page.
        const giftCardId = event.data.object.metadata?.giftCardId;
        if (giftCardId) await (await import("./parity.ts")).confirmGiftCard(deps, giftCardId);
        const invoiceId = event.data.object.metadata?.invoiceId;
        if (invoiceId) {
          const inv = await db.query.invoices.findFirst({ where: eq(invoices.id, invoiceId) });
          const b = inv ? await db.query.businesses.findFirst({ where: eq(businesses.id, inv.businessId) }) : null;
          if (inv && b) await confirmCardLink(deps, b, inv);
        }
        break;
      }
      case "account.updated": {
        const a = event.data.object;
        await db.update(businesses).set({ chargesEnabled: a.charges_enabled }).where(eq(businesses.stripeAccountId, a.id));
        break;
      }
      case "checkout.session.completed": {
        const s = event.data.object;
        // A usage pack: add its credits (webhook events are de-duplicated, so a retry can't credit twice).
        if (s.mode === "payment" && s.metadata?.pack && s.metadata.businessId && s.metadata.pack in PACKS) {
          const pk = PACKS[s.metadata.pack as PackKey];
          await addCredits(deps, s.metadata.businessId, pk.meter, pk.amount);
        }
        if (s.mode === "subscription" && s.client_reference_id) {
          await db.update(businesses).set({
            stripeCustomerId: typeof s.customer === "string" ? s.customer : s.customer?.id,
            stripeSubscriptionId: typeof s.subscription === "string" ? s.subscription : s.subscription?.id,
            subscriptionStatus: "active",
            plan: tierOf(s.metadata?.tier) ?? "growth",
          }).where(eq(businesses.id, s.client_reference_id));
        }
        break;
      }
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const sub = event.data.object;
        // Plan changes made in Stripe's portal come through here: read the tier from the price.
        const price = sub.items?.data?.[0]?.price;
        const fromPrice = Object.entries(deps.config.subscriptionPrices ?? {}).find(([, id]) => id === price?.id)?.[0];
        const tier = tierOf(fromPrice) ?? tierOf(price?.lookup_key?.replace(/^furwell_|_monthly$/g, "")) ?? tierOf(sub.metadata?.tier);
        await db.update(businesses).set({ subscriptionStatus: sub.status, ...(tier && event.type === "customer.subscription.updated" ? { plan: tier } : {}) }).where(eq(businesses.stripeSubscriptionId, sub.id));
        break;
      }
    }
    return c.json({ received: true });
  });

  return r;
}
