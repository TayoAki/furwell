import type { Db } from "./db/client.ts";
import type { businesses, memberships, users } from "./db/schema.ts";
import type { Ai } from "./lib/ai.ts";
import type { Geo } from "./lib/geo.ts";
import type { Notifier } from "./lib/notify.ts";
import type { Payments } from "./lib/payments.ts";
import type { Storage } from "./lib/storage.ts";

export interface Config {
  /** Public URL of the web app (booking pages, Stripe redirects). */
  webUrl: string;
  /** Public URL of this API (used to build photo URLs). */
  apiUrl: string;
  /** Print sign-in codes in API responses — local dev and tests only. */
  exposeDevCodes: boolean;
  marketplaceFee: { pct: number; fixed: number };
  /** Stripe Billing price for the business subscription (legacy single plan; used for Growth when the tier prices aren't set). */
  subscriptionPriceId: string;
  /** Stripe prices per tier (set from env or created at startup). */
  subscriptionPrices?: Partial<Record<import("./lib/plans.ts").PaidTier, string>>;
  trialDays: number;
}

export interface Deps {
  db: Db;
  payments: Payments;
  notify: Notifier;
  storage: Storage;
  geo: Geo;
  /** Claude, when ANTHROPIC_API_KEY is set (AI receptionist, smarter scheduling). */
  ai?: Ai;
  /** Composio: each business's connected Gmail, Calendar, Instagram… (COMPOSIO_API_KEY). */
  composio?: import("./lib/composio.ts").Composio;
  /** Attaches businesses' own domains to the web service (Railway API). */
  domains?: import("./lib/domains.ts").DomainProvider;
  /** Buying and releasing businesses' own phone numbers (Twilio). */
  phones?: import("./lib/twilio.ts").PhoneProvider;
  /** Tests: stands in for businesses' own AI providers. */
  byoAi?: (provider: string, key: string, model: string) => import("./lib/ai.ts").Ai;
  /** Calls this API in-process as a signed-in user (set by createApp; the assistant's tools use it). */
  internal?: (method: string, path: string, token: string, body?: unknown) => Promise<{ status: number; json: unknown }>;
  /** Expo push (customer app + business mode). */
  push?: import("./lib/push.ts").Pusher;
  config: Config;
  now?: () => Date;
  /** Set by the AI receptionist (Phase 6) to auto-answer inbound texts. */
  onInboundSms?: (r: { message: { body: string }; client: { id: string }; business: Business }) => Promise<unknown>;
}

export type User = typeof users.$inferSelect;
export type Business = typeof businesses.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type Role = Membership["role"];

export type Env = {
  Variables: {
    user: User;
    business: Business;
    membership: Membership;
  };
};
