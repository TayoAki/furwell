export interface PaymentsHook {
  stripeEnabled: boolean;
  /** Opens Stripe PaymentSheet for the booking (the server sets the amount). Resolves with the PaymentIntent id, or `cancelled`. */
  pay(token: string, booking: { dogIds: string[]; serviceIds: string[] }, description: string): Promise<{ paymentIntentId: string } | { cancelled: true }>;
  /** Opens PaymentSheet in setup mode to save a card. */
  addCard(token: string): Promise<{ ok: true } | { cancelled: true }>;
  /** Pays an existing PaymentIntent (Furwell books first, then charges). */
  payIntent(clientSecret: string, description: string): Promise<{ ok: true } | { cancelled: true }>;
}
