import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { confirmCardLink } from "../services/checkout.ts";
import type { Deps, Env } from "../context.ts";
import { businesses, webhookEvents, invoices } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { HttpError } from "../lib/http.ts";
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

  /** Stripe Billing: subscribe the business to the platform plan via Checkout. */
  biz.post("/subscribe", async (c) => {
    const b = c.get("business");
    if (deps.payments.live && !deps.config.subscriptionPriceId) throw new HttpError(500, "Set STRIPE_SUBSCRIPTION_PRICE_ID.", "config");
    const s = await deps.payments.subscriptionCheckout({
      customerEmail: b.email ?? c.get("user").email,
      customerId: b.stripeCustomerId,
      priceId: deps.config.subscriptionPriceId,
      businessId: b.id,
      successUrl: `${web}/dashboard/${b.id}/settings/billing?subscribed=1`,
      cancelUrl: `${web}/dashboard/${b.id}/settings/billing`,
    });
    return c.json({ url: s.url });
  });

  r.route("/businesses/:businessId/billing", biz);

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
        if (s.mode === "subscription" && s.client_reference_id) {
          await db.update(businesses).set({
            stripeCustomerId: typeof s.customer === "string" ? s.customer : s.customer?.id,
            stripeSubscriptionId: typeof s.subscription === "string" ? s.subscription : s.subscription?.id,
            subscriptionStatus: "active",
            plan: "pro",
          }).where(eq(businesses.id, s.client_reference_id));
        }
        break;
      }
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const sub = event.data.object;
        await db.update(businesses).set({ subscriptionStatus: sub.status }).where(eq(businesses.stripeSubscriptionId, sub.id));
        break;
      }
    }
    return c.json({ received: true });
  });

  return r;
}
