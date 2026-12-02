/**
 * Furwell plans: what each tier includes and its monthly limits. Change prices, limits or features here only;
 * the API gates, the usage meters, the Settings plan page and the marketing site all read this.
 *
 * Limits are monthly and reset on the 1st (UTC). null = unlimited.
 *
 * Sized for an 80%+ gross margin at typical use (half the limits) and 70%+ with every limit used. Cost per business,
 * per month (Dec 2026 prices):
 *   fixed    Stripe on the subscription 3.6% + 30¢ · Connect $2 + weekly payouts $1 · hosting/email/storage $2–3
 *            Growth/Pro: own number $1.15 + Low-Volume Mixed 10DLC campaign $1.50 + one-time $19.50 over 12 months
 *   per text ~1.44¢ (Twilio 0.83¢ + carrier ~0.4¢ outbound, plus ~25% as many inbound at 0.83¢)
 *   per AI   ~1¢ blended (receptionist, autopilot and site copy on Haiku 5.5; owner chat on Sonnet 5.5)
 *   Starter  typical $9.72 (80%)  at limits $12.38 (75%)
 *   Growth   typical $19.70 (80%) at limits $25.74 (74%)
 *   Pro      typical $29.26 (80%) at limits $42.56 (71%)
 *   Bakers   typical $4.80 (83%)  at limits $6.25 (78%). Bakeries only. No own number (texts go from the shared
 *            messaging service), and card payments carry a 0.5% Bakers fee (3.65% + 30¢ in all, still under
 *            Bakesy's 3.9% + 30¢) that covers Connect's $2 active-account fee and payouts from about $600/month in
 *            card sales; payouts are monthly.
 * Raising a limit or a price changes these; re-run the numbers before you do.
 */
export const TIERS = ["starter", "growth", "pro"] as const;
export type Tier = (typeof TIERS)[number];
/** Every plan you can pay for: the three main tiers plus Bakers ($29, bakeries only). */
export const PAID_TIERS = [...TIERS, "baker"] as const;
export type PaidTier = (typeof PAID_TIERS)[number];
/** What a business's plan resolves to: a paid tier, or the free trial (Pro features, small limits). */
export type PlanKey = PaidTier | "trial";

export const FEATURES = {
  aiReceptionist: "AI receptionist answers texts and books",
  ownPhoneNumber: "Your own phone number with missed-call text-back",
  customDomain: "Your own domain for your website",
  growthAutomations: "Instant lead replies, win-back and cross-sell offers",
  campaigns: "Text and email campaigns",
  memberships: "Memberships and packages",
  quickbooks: "QuickBooks sync",
  connectedApps: "Connected apps (Gmail, Calendar, Instagram and more)",
  payrollExports: "Payroll exports for Gusto and QuickBooks Payroll",
  adTracking: "Google Analytics and Meta Pixel on your site",
  autopilot: "AI autopilot (morning plan, inbox triage, review replies, weekly report)",
  aiActs: "Let the AI make routine changes without asking",
  apiAccess: "API and MCP access for other AI tools",
  multiLocation: "Multiple locations with one dashboard",
  byoAi: "Bring your own AI key (OpenAI, Anthropic or OpenRouter) for unlimited AI messages",
} as const;
export type Feature = keyof typeof FEATURES;

export const METERS = { sms: "Texts sent", ai: "AI messages" } as const;
export type Meter = keyof typeof METERS;

export interface Plan {
  key: PlanKey;
  name: string;
  /** Monthly price in cents (0 for the trial). */
  price: number;
  blurb: string;
  staff: number | null;
  locations: number | null;
  limits: Record<Meter, number | null>;
  features: Feature[];
}

const GROWTH: Feature[] = ["byoAi", "aiReceptionist", "ownPhoneNumber", "customDomain", "growthAutomations", "campaigns", "memberships", "quickbooks", "connectedApps", "payrollExports", "adTracking"];
const PRO: Feature[] = [...GROWTH, "autopilot", "aiActs", "apiAccess", "multiLocation"];

export const PLANS: Record<PlanKey, Plan> = {
  starter: {
    key: "starter", name: "Starter", price: 4900, blurb: "Everything to run a one-person shop: booking, payments, reminders, a website and a customer portal.",
    staff: 2, locations: 1, limits: { sms: 300, ai: 100 }, features: [],
  },
  growth: {
    key: "growth", name: "Growth", price: 9900, blurb: "For a growing team: the AI receptionist, your own number, automations that bring clients back, and your books synced.",
    staff: 6, locations: 1, limits: { sms: 700, ai: 200 }, features: GROWTH,
  },
  pro: {
    key: "pro", name: "Pro", price: 14900, blurb: "For busy and multi-location businesses: AI autopilot, API access and every location in one place.",
    staff: null, locations: 5, limits: { sms: 1500, ai: 500 }, features: PRO,
  },
  baker: {
    key: "baker", name: "Bakers", price: 2900, blurb: "For home and small bakeries: menu with pickup times, custom cake quotes, drops, recipe costing, labels and a bake list.",
    staff: 2, locations: 1, limits: { sms: 150, ai: 75 }, features: ["aiReceptionist", "customDomain", "growthAutomations", "campaigns", "byoAi"],
  },
  trial: {
    key: "trial", name: "Free trial", price: 0, blurb: "Every Pro feature, with small limits, for 14 days.",
    staff: null, locations: 1, limits: { sms: 100, ai: 50 }, features: PRO,
  },
};

/**
 * Packs of extra usage, bought any time on any paid plan or the trial. Credits are used once the month's plan limit is
 * reached and never expire. Priced for 70%+ margin after Stripe's fee (texts ~1.44¢ each, AI ~1¢).
 */
export const PACKS = {
  texts_500: { meter: "sms", amount: 500, price: 2900, label: "500 more texts" },
  texts_2000: { meter: "sms", amount: 2000, price: 10900, label: "2,000 more texts" },
  ai_500: { meter: "ai", amount: 500, price: 2000, label: "500 more AI messages" },
} as const satisfies Record<string, { meter: Meter; amount: number; price: number; label: string }>;
export type PackKey = keyof typeof PACKS;
export const publicPacks = () => Object.entries(PACKS).map(([key, p]) => ({ key, ...p }));

/** The plan a business is on now. Trial → trial; lapsed trial or cancelled subscription → Starter limits. */
export function planOf(b: { plan: string; subscriptionStatus: string; trialEndsAt?: Date | null; industry?: string | null }, now = new Date()): Plan {
  // Bakeries fall back to Bakers, everyone else to Starter.
  const floor = b.industry === "baking" ? PLANS.baker : PLANS.starter;
  if (b.plan === "trial" || !PAID_TIERS.includes(b.plan as PaidTier)) {
    const trialOver = b.trialEndsAt ? b.trialEndsAt < now : false;
    return trialOver && b.subscriptionStatus !== "active" ? floor : PLANS.trial;
  }
  if (["canceled", "unpaid", "incomplete_expired"].includes(b.subscriptionStatus)) return floor;
  return PLANS[b.plan as PaidTier];
}

/** Extra % on card payments for a plan (Bakers carries 0.5% to cover Connect). */
export const cardMarkupPct = (p: Plan) => (p.key === "baker" ? 0.5 : 0);
/** Plans a business can choose: bakeries see Bakers instead of Starter. */
export const tiersFor = (industry?: string | null): PaidTier[] => (industry === "baking" ? ["baker", "growth", "pro"] : [...TIERS]);

export const has = (p: Plan, f: Feature) => p.features.includes(f);
/** The cheapest tier that includes a feature (for "upgrade to …" messages). */
export const tierFor = (f: Feature): Tier => TIERS.find((t) => PLANS[t].features.includes(f)) ?? "pro";
export const tierForStaff = (n: number): Tier => TIERS.find((t) => PLANS[t].staff === null || PLANS[t].staff! >= n) ?? "pro";
export const tierForLocations = (n: number): Tier => TIERS.find((t) => PLANS[t].locations === null || PLANS[t].locations! >= n) ?? "pro";

/** Public list for pricing pages. */
export const publicPlans = (industry?: string | null) => tiersFor(industry).map((t) => {
  const p = PLANS[t];
  return { key: p.key, name: p.name, price: p.price, blurb: p.blurb, staff: p.staff, locations: p.locations, limits: p.limits, features: p.features.map((f) => ({ key: f, label: FEATURES[f] })) };
});
