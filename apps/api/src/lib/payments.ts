import Stripe from "stripe";

/**
 * Everything the API needs from Stripe, behind an interface so tests and local dev
 * run without keys (`fakePayments`) and production uses `stripePayments`.
 *
 * Model: Stripe Connect (Express accounts). Customer charges are destination charges
 * on the platform with `application_fee_amount` (marketplace fee) and `transfer_data.destination`
 * (the business). The business's own SaaS subscription uses Stripe Billing on the platform.
 */
export interface Payments {
  live: boolean;
  createConnectedAccount(input: { email: string; businessName: string; country: string }): Promise<{ accountId: string }>;
  onboardingLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<{ url: string }>;
  accountStatus(accountId: string): Promise<{ chargesEnabled: boolean; payoutsEnabled: boolean }>;
  createPaymentIntent(input: {
    amount: number;
    currency: string;
    destination: string;
    applicationFee: number;
    description: string;
    metadata: Record<string, string>;
  }): Promise<{ id: string; clientSecret: string }>;
  retrievePaymentIntent(id: string): Promise<{ id: string; status: string; amount: number; metadata: Record<string, string> }>;
  refund(paymentIntentId: string, amount: number): Promise<{ id: string }>;
  subscriptionCheckout(input: { customerEmail: string; priceId: string; businessId: string; successUrl: string; cancelUrl: string; customerId?: string | null; tier?: string }): Promise<{ url: string }>;
  /** One-time Checkout for a usage pack, paid to the platform. */
  packCheckout(input: { customerEmail: string; customerId?: string | null; businessId: string; pack: string; name: string; amount: number; successUrl: string; cancelUrl: string }): Promise<{ url: string }>;
  /** Stripe's customer portal: change plan, update card, see invoices, cancel. */
  billingPortal(customerId: string, returnUrl: string): Promise<{ url: string }>;
  /** Moves an existing subscription to another price (prorated). */
  changeSubscription(subscriptionId: string, priceId: string, tier: string): Promise<void>;
  parseWebhook(raw: Buffer, signature: string): Stripe.Event;
  /* Card on file (Phase 4): a platform-level customer, charged as a destination charge to the business. */
  ensureCustomer(input: { email?: string | null; name: string; existingId?: string | null; metadata: Record<string, string> }): Promise<string>;
  setupIntent(customerId: string): Promise<{ id: string; clientSecret: string }>;
  detachCard(customerId: string, paymentMethodId: string): Promise<boolean>;
  listCards(customerId: string): Promise<{ id: string; brand: string; last4: string; expMonth: number; expYear: number }[]>;
  /* In-person card readers (Stripe Terminal, server-driven). */
  terminalLocation(input: { displayName: string; line1: string; city: string; state: string; postalCode: string; country: string }): Promise<string>;
  registerReader(input: { registrationCode: string; label: string; locationId: string }): Promise<{ id: string; label: string; status: string; deviceType: string }>;
  listReaders(locationId: string): Promise<{ id: string; label: string; status: string; deviceType: string }[]>;
  processOnReader(input: { readerId: string; amount: number; destination: string; description: string; metadata: Record<string, string> }): Promise<{ paymentIntentId: string }>;
  cancelReader(readerId: string): Promise<void>;
  chargeSaved(input: { customerId: string; amount: number; destination: string; applicationFee: number; description: string; metadata: Record<string, string> }): Promise<{ id: string; status: string }>;
}

/**
 * Card fees on a business's own sales are the business's, not the platform's. Charges are destination charges on the
 * platform account, so Stripe bills the platform; the application fee takes Stripe's rate back from the business's
 * share (online 2.9% + 30¢, in person 2.7% + 5¢, plus 0.25% for Connect payouts), plus PAYMENTS_MARKUP_PCT if you
 * set one. Override the rates with STRIPE_FEE_PCT / STRIPE_FEE_FIXED_CENTS for negotiated pricing.
 */
export function processingFee(amount: number, kind: "online" | "in_person", env = process.env) {
  const pct = kind === "online" ? Number(env.STRIPE_FEE_PCT ?? 2.9) : Number(env.STRIPE_FEE_IN_PERSON_PCT ?? 2.7);
  const fixed = kind === "online" ? Number(env.STRIPE_FEE_FIXED_CENTS ?? 30) : Number(env.STRIPE_FEE_IN_PERSON_FIXED_CENTS ?? 5);
  const payout = 0.25, markup = Number(env.PAYMENTS_MARKUP_PCT ?? 0);
  return Math.ceil(amount * (pct + payout + markup) / 100) + fixed;
}
const withProcessing = (amount: number, platformFee: number | undefined, kind: "online" | "in_person") =>
  Math.min(amount - 1, (platformFee ?? 0) + processingFee(amount, kind));

/** `webhookSecrets`: one per Stripe endpoint (platform and Connect). A getter, so secrets created at startup apply at once. */
export function stripePayments(secretKey: string, webhookSecrets: string | (() => string[])): Payments {
  const secrets = () => (typeof webhookSecrets === "string" ? [webhookSecrets] : webhookSecrets()).filter(Boolean);
  const stripe = new Stripe(secretKey);
  return {
    live: true,
    async createConnectedAccount({ email, businessName, country }) {
      const a = await stripe.accounts.create({
        type: "express",
        email,
        country,
        business_profile: { name: businessName, mcc: "7299" },
        capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
        // Weekly payouts (Fridays): Connect charges per payout, so daily payouts cost ~5× as much.
        settings: { payouts: { schedule: { interval: "weekly", weekly_anchor: "friday" } } },
      });
      return { accountId: a.id };
    },
    async onboardingLink(accountId, returnUrl, refreshUrl) {
      const l = await stripe.accountLinks.create({ account: accountId, return_url: returnUrl, refresh_url: refreshUrl, type: "account_onboarding" });
      return { url: l.url };
    },
    async accountStatus(accountId) {
      const a = await stripe.accounts.retrieve(accountId);
      return { chargesEnabled: a.charges_enabled, payoutsEnabled: a.payouts_enabled };
    },
    async createPaymentIntent(i) {
      const pi = await stripe.paymentIntents.create({
        amount: i.amount,
        currency: i.currency,
        description: i.description,
        automatic_payment_methods: { enabled: true },
        application_fee_amount: withProcessing(i.amount, i.applicationFee, "online"),
        transfer_data: { destination: i.destination },
        metadata: i.metadata,
      });
      return { id: pi.id, clientSecret: pi.client_secret! };
    },
    async retrievePaymentIntent(id) {
      const pi = await stripe.paymentIntents.retrieve(id);
      return { id: pi.id, status: pi.status, amount: pi.amount, metadata: pi.metadata };
    },
    async refund(paymentIntentId, amount) {
      const r = await stripe.refunds.create({ payment_intent: paymentIntentId, amount, refund_application_fee: false, reverse_transfer: true }); // Stripe keeps its fee on refunds, so the business does too.
      return { id: r.id };
    },
    async subscriptionCheckout(i) {
      const s = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [{ price: i.priceId, quantity: 1 }],
        customer: i.customerId ?? undefined,
        customer_email: i.customerId ? undefined : i.customerEmail,
        client_reference_id: i.businessId,
        subscription_data: { metadata: { businessId: i.businessId, tier: i.tier ?? "" } },
        metadata: { businessId: i.businessId, tier: i.tier ?? "" },
        allow_promotion_codes: true,
        success_url: i.successUrl,
        cancel_url: i.cancelUrl,
      });
      return { url: s.url! };
    },
    async billingPortal(customerId, returnUrl) {
      return { url: (await stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl })).url };
    },
    async packCheckout(i) {
      const s = await stripe.checkout.sessions.create({
        mode: "payment",
        ...(i.customerId ? { customer: i.customerId } : { customer_email: i.customerEmail }),
        line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: i.amount, product_data: { name: `Furwell: ${i.name}` } } }],
        metadata: { businessId: i.businessId, pack: i.pack },
        success_url: i.successUrl,
        cancel_url: i.cancelUrl,
      });
      return { url: s.url! };
    },
    async changeSubscription(subscriptionId, priceId, tier) {
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      await stripe.subscriptions.update(subscriptionId, { items: [{ id: sub.items.data[0]!.id, price: priceId }], proration_behavior: "create_prorations", metadata: { ...sub.metadata, tier } });
    },
    async terminalLocation(i) {
      const l = await stripe.terminal.locations.create({ display_name: i.displayName, address: { line1: i.line1, city: i.city, state: i.state, postal_code: i.postalCode, country: i.country } });
      return l.id;
    },
    async registerReader(i) {
      const r = await stripe.terminal.readers.create({ registration_code: i.registrationCode, label: i.label, location: i.locationId });
      return { id: r.id, label: r.label ?? i.label, status: r.status ?? "offline", deviceType: r.device_type };
    },
    async listReaders(locationId) {
      const list = await stripe.terminal.readers.list({ location: locationId, limit: 50 });
      return list.data.map((r) => ({ id: r.id, label: r.label ?? r.id, status: r.status ?? "offline", deviceType: r.device_type }));
    },
    async processOnReader(i) {
      const pi = await stripe.paymentIntents.create({ amount: i.amount, currency: "usd", allowed_payment_method_types: ["card_present"], capture_method: "automatic", description: i.description, metadata: i.metadata, application_fee_amount: withProcessing(i.amount, 0, "in_person"), transfer_data: { destination: i.destination } });
      await stripe.terminal.readers.processPaymentIntent(i.readerId, { payment_intent: pi.id });
      return { paymentIntentId: pi.id };
    },
    async cancelReader(readerId) {
      await stripe.terminal.readers.cancelAction(readerId);
    },
    async ensureCustomer(i) {
      if (i.existingId) return i.existingId;
      const c = await stripe.customers.create({ email: i.email ?? undefined, name: i.name, metadata: i.metadata });
      return c.id;
    },
    async setupIntent(customerId) {
      const si = await stripe.setupIntents.create({ customer: customerId, usage: "off_session", automatic_payment_methods: { enabled: true } });
      return { id: si.id, clientSecret: si.client_secret! };
    },
    async detachCard(customerId, pmId) {
      const pm = await stripe.paymentMethods.retrieve(pmId).catch(() => null);
      if (!pm || pm.customer !== customerId) return false;
      await stripe.paymentMethods.detach(pmId);
      return true;
    },
    async listCards(customerId) {
      const list = await stripe.paymentMethods.list({ customer: customerId, type: "card" });
      return list.data.map((m) => ({ id: m.id, brand: m.card!.brand, last4: m.card!.last4, expMonth: m.card!.exp_month, expYear: m.card!.exp_year }));
    },
    async chargeSaved(i) {
      const cards = await stripe.paymentMethods.list({ customer: i.customerId, type: "card", limit: 1 });
      const pm = cards.data[0];
      if (!pm) return { id: "", status: "no_card" };
      try {
        const pi = await stripe.paymentIntents.create({
          amount: i.amount, currency: "usd", customer: i.customerId, payment_method: pm.id, off_session: true, confirm: true,
          description: i.description, metadata: i.metadata, application_fee_amount: withProcessing(i.amount, i.applicationFee, "online"), transfer_data: { destination: i.destination },
        });
        return { id: pi.id, status: pi.status };
      } catch (e) {
        const err = e as { payment_intent?: { id: string }; code?: string };
        return { id: err.payment_intent?.id ?? "", status: err.code ?? "failed" };
      }
    },
    parseWebhook(raw, signature) {
      let last: unknown = new Error("No Stripe webhook secret set yet.");
      for (const secret of secrets()) {
        try { return stripe.webhooks.constructEvent(raw, signature, secret); } catch (e) { last = e; }
      }
      throw last;
    },
  };
}

/** In-memory stand-in: lets every flow run end-to-end without Stripe keys. */
export function fakePayments(): Payments & { intents: Map<string, { status: string; amount: number; metadata: Record<string, string> }> } {
  const intents = new Map<string, { status: string; amount: number; metadata: Record<string, string> }>();
  let n = 0;
  const readers = new Map<string, { id: string; label: string; status: string; deviceType: string }[]>();
  const cards = new Map<string, { id: string; brand: string; last4: string; expMonth: number; expYear: number }[]>();
  return {
    live: false,
    intents,
    async createConnectedAccount() {
      return { accountId: `acct_fake_${++n}` };
    },
    async onboardingLink(accountId, returnUrl) {
      return { url: `${returnUrl}?fake_onboarding=${accountId}` };
    },
    async accountStatus() {
      return { chargesEnabled: true, payoutsEnabled: true };
    },
    async createPaymentIntent(i) {
      const id = `pi_fake_${++n}`;
      intents.set(id, { status: "requires_payment_method", amount: i.amount, metadata: i.metadata });
      return { id, clientSecret: `${id}_secret` };
    },
    async retrievePaymentIntent(id) {
      const pi = intents.get(id);
      if (!pi) throw new Error("No such payment intent");
      return { id, ...pi };
    },
    async refund() {
      return { id: `re_fake_${++n}` };
    },
    async billingPortal(_c, returnUrl) {
      return { url: returnUrl };
    },
    async packCheckout(i) {
      return { url: `${i.successUrl}${i.successUrl.includes("?") ? "&" : "?"}fake_pack=${i.pack}` };
    },
    async changeSubscription() {},
    async subscriptionCheckout(i) {
      return { url: `${i.successUrl}${i.successUrl.includes("?") ? "&" : "?"}fake_checkout=${i.businessId}` };
    },
    async ensureCustomer(i) {
      return i.existingId ?? `cus_fake_${++n}`;
    },
    async terminalLocation() {
      return `tml_fake_${++n}`;
    },
    async registerReader(i) {
      const r = { id: `tmr_fake_${++n}`, label: i.label, status: "online", deviceType: "simulated_wisepos_e" };
      readers.set(i.locationId, [...(readers.get(i.locationId) ?? []), r]);
      return r;
    },
    async listReaders(locationId) {
      return readers.get(locationId) ?? [];
    },
    async processOnReader(i) {
      // Test mode: the simulated reader approves the card right away.
      const id = `pi_fake_${++n}`;
      intents.set(id, { status: "succeeded", amount: i.amount, metadata: i.metadata });
      return { paymentIntentId: id };
    },
    async cancelReader() {},
    async setupIntent(customerId) {
      // Test mode: saving a card always succeeds.
      cards.set(customerId, [{ id: `pm_fake_${++n}`, brand: "visa", last4: "4242", expMonth: 12, expYear: 2030 }]);
      return { id: `seti_fake_${n}`, clientSecret: `seti_fake_${n}_secret` };
    },
    async listCards(customerId) {
      return cards.get(customerId) ?? [];
    },
    async detachCard(customerId, pmId) {
      const list = cards.get(customerId) ?? [];
      if (!list.some((c) => c.id === pmId)) return false;
      cards.set(customerId, list.filter((c) => c.id !== pmId));
      return true;
    },
    async chargeSaved(i) {
      if (!(cards.get(i.customerId) ?? []).length) return { id: "", status: "no_card" };
      const id = `pi_fake_${++n}`;
      intents.set(id, { status: "succeeded", amount: i.amount, metadata: i.metadata });
      return { id, status: "succeeded" };
    },
    parseWebhook() {
      throw new Error("Webhooks need real Stripe keys.");
    },
  };
}
