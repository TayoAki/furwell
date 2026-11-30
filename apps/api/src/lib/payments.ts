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
  subscriptionCheckout(input: { customerEmail: string; priceId: string; businessId: string; successUrl: string; cancelUrl: string; customerId?: string | null }): Promise<{ url: string }>;
  parseWebhook(raw: Buffer, signature: string): Stripe.Event;
}

export function stripePayments(secretKey: string, webhookSecret: string): Payments {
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
        application_fee_amount: i.applicationFee || undefined,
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
      const r = await stripe.refunds.create({ payment_intent: paymentIntentId, amount, refund_application_fee: true, reverse_transfer: true });
      return { id: r.id };
    },
    async subscriptionCheckout(i) {
      const s = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [{ price: i.priceId, quantity: 1 }],
        customer: i.customerId ?? undefined,
        customer_email: i.customerId ? undefined : i.customerEmail,
        client_reference_id: i.businessId,
        subscription_data: { metadata: { businessId: i.businessId } },
        success_url: i.successUrl,
        cancel_url: i.cancelUrl,
      });
      return { url: s.url! };
    },
    parseWebhook(raw, signature) {
      return stripe.webhooks.constructEvent(raw, signature, webhookSecret);
    },
  };
}

/** In-memory stand-in: lets every flow run end-to-end without Stripe keys. */
export function fakePayments(): Payments & { intents: Map<string, { status: string; amount: number; metadata: Record<string, string> }> } {
  const intents = new Map<string, { status: string; amount: number; metadata: Record<string, string> }>();
  let n = 0;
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
    async subscriptionCheckout(i) {
      return { url: `${i.successUrl}?fake_checkout=${i.businessId}` };
    },
    parseWebhook() {
      throw new Error("Webhooks need real Stripe keys.");
    },
  };
}
