/**
 * Furwell plans: what each tier includes and its monthly limits. Change prices, limits or features here only;
 * the API gates, the usage meters, the Settings plan page and the marketing site all read this.
 *
 * Limits are monthly and reset on the 1st (UTC). null = unlimited.
 */
export const TIERS = ["starter", "growth", "pro"] as const;
export type Tier = (typeof TIERS)[number];
/** What a business's plan resolves to: a paid tier, or the free trial (Pro features, small limits). */
export type PlanKey = Tier | "trial";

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

const GROWTH: Feature[] = ["aiReceptionist", "ownPhoneNumber", "customDomain", "growthAutomations", "campaigns", "memberships", "quickbooks", "connectedApps", "payrollExports", "adTracking"];
const PRO: Feature[] = [...GROWTH, "autopilot", "aiActs", "apiAccess", "multiLocation"];

export const PLANS: Record<PlanKey, Plan> = {
  starter: {
    key: "starter", name: "Starter", price: 4900, blurb: "Everything to run a one-person shop: booking, payments, reminders, a website and a customer portal.",
    staff: 2, locations: 1, limits: { sms: 300, ai: 50 }, features: [],
  },
  growth: {
    key: "growth", name: "Growth", price: 9900, blurb: "For a growing team: the AI receptionist, your own number, automations that bring clients back, and your books synced.",
    staff: 6, locations: 1, limits: { sms: 1500, ai: 500 }, features: GROWTH,
  },
  pro: {
    key: "pro", name: "Pro", price: 14900, blurb: "For busy and multi-location businesses: AI autopilot, API access and every location in one place.",
    staff: null, locations: 5, limits: { sms: 3000, ai: 1500 }, features: PRO,
  },
  trial: {
    key: "trial", name: "Free trial", price: 0, blurb: "Every Pro feature, with small limits, for 14 days.",
    staff: null, locations: 1, limits: { sms: 200, ai: 150 }, features: PRO,
  },
};

/** The plan a business is on now. Trial → trial; lapsed trial or cancelled subscription → Starter limits. */
export function planOf(b: { plan: string; subscriptionStatus: string; trialEndsAt?: Date | null }, now = new Date()): Plan {
  if (b.plan === "trial" || !TIERS.includes(b.plan as Tier)) {
    const trialOver = b.trialEndsAt ? b.trialEndsAt < now : false;
    return trialOver && b.subscriptionStatus !== "active" ? PLANS.starter : PLANS.trial;
  }
  if (["canceled", "unpaid", "incomplete_expired"].includes(b.subscriptionStatus)) return PLANS.starter;
  return PLANS[b.plan as Tier];
}

export const has = (p: Plan, f: Feature) => p.features.includes(f);
/** The cheapest tier that includes a feature (for "upgrade to …" messages). */
export const tierFor = (f: Feature): Tier => TIERS.find((t) => PLANS[t].features.includes(f)) ?? "pro";
export const tierForStaff = (n: number): Tier => TIERS.find((t) => PLANS[t].staff === null || PLANS[t].staff! >= n) ?? "pro";
export const tierForLocations = (n: number): Tier => TIERS.find((t) => PLANS[t].locations === null || PLANS[t].locations! >= n) ?? "pro";

/** Public list for pricing pages. */
export const publicPlans = () => TIERS.map((t) => {
  const p = PLANS[t];
  return { key: p.key, name: p.name, price: p.price, blurb: p.blurb, staff: p.staff, locations: p.locations, limits: p.limits, features: p.features.map((f) => ({ key: f, label: FEATURES[f] })) };
});
