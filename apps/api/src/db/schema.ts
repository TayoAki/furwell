import { sql } from "drizzle-orm";
import type { BakerySettings, Chosen, EventSettings, Material, OfferLine, OptionGroup, OptionRule, RecipeLine, RentalSettings } from "@furwell/core";
import {
  bigserial,
  type AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* All money is integer cents. All instants are timestamptz (UTC). Dates without time are `date`. */

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const roleEnum = pgEnum("role", ["owner", "manager", "front_desk", "staff"]);
export const careTypeEnum = pgEnum("care_type", ["grooming", "boarding", "daycare", "scoop", "rental", "event"]);
export const petSizeEnum = pgEnum("pet_size", ["small", "medium", "large", "giant"]);
export const businessKindEnum = pgEnum("business_kind", ["salon", "mobile", "facility", "hybrid", "scooper", "rental", "events", "home_bakery", "bakery"]);
export const apptStatusEnum = pgEnum("appointment_status", [
  "requested",
  "confirmed",
  "checked_in",
  "in_progress",
  "ready",
  "completed",
  "cancelled",
  "no_show",
  "skipped",
]);
export const paymentStatusEnum = pgEnum("payment_status", ["unpaid", "deposit_paid", "paid", "partially_refunded", "refunded"]);
export const bookingSourceEnum = pgEnum("booking_source", ["marketplace", "booking_link", "staff"]);

/* ---------------------------------- identity ---------------------------------- */

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  phone: text("phone"),
  createdAt: createdAt(),
});

export const loginCodes = pgTable("login_codes", {
  email: text("email").primaryKey(),
  codeHash: text("code_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  tries: integer("tries").notNull().default(0),
});

export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: ts("expires_at").notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/* ---------------------------------- tenants ----------------------------------- */

export interface BusinessSettings {
  minLeadMin: number;
  maxAdvanceDays: number;
  slotStepMin: number;
  cancelWindowHours: number;
  cancelFeePct: number;
  depositPct: number; // 0 = no deposit
  autoConfirm: boolean; // false = online bookings arrive as "requested"
  daycareCapacity: number;
  boardingCheckInMin: number; // local minutes, e.g. 9:00
  boardingCheckOutMin: number;
  /* Phase 3–4 (older rows may lack these; read through settingsOf()). */
  taxPct?: number; // retail sales tax, %
  noShowFeePct?: number; // charged to the card on file when marked no-show
  reminderHours?: number; // 0 = off
  reviewRequests?: boolean;
  rebookWeeks?: number; // 0 = off; nudge clients this long after their last groom
  vaccineAlerts?: boolean;
  abandonedRecovery?: boolean;
  aiReceptionist?: boolean;
  autoDispatch?: boolean;
  googleBooking?: boolean;
  waitlistOfferMinutes?: number;
  aiInstructions?: string;
  /** AI assistant: suggest = every change waits for approval; act = routine changes run, money/mass messages/public posts wait; auto = everything runs. */
  aiAutonomy?: "suggest" | "act" | "auto";
  autopilot?: { morningPlan: boolean; inboxTriage: boolean; reviewReplies: boolean; weeklyReport: boolean };
  /** How new yard plans are billed: each visit when it's done, once a month for last month's visits, or by hand. */
  scoopBilling?: "per_visit" | "monthly" | "manual";
  /** Instant reply to new leads + text/push to the owner. */
  leadAutoReply?: boolean;
  /** Paused/cancelled yard clients at 30 and 60 days. */
  winBack?: boolean;
  /** Unpaid invoices at 3, 7 and 14 days past due. */
  invoiceReminders?: boolean;
  /** Preset cross-sell offers sent after a visit. Each points at the service to offer. */
  crossSells?: Partial<Record<CrossSellRule, { enabled: boolean; serviceId?: string | null }>>;
  /** Missed-call text-back on the business's own Twilio number. */
  missedCallTextBack?: boolean;
  /** Party rentals: delivery pricing, damage waiver and setup/pickup times. Read through rentalSettingsOf(). */
  rental?: Partial<RentalSettings>;
  /** Event jobs (balloon decor): jobs per day, blackouts, deposits and balance timing. Read through eventSettingsOf(). */
  events?: Partial<EventSettings>;
  /** Bakeries: costing rates, cottage food state and label, payments, tax and the iCal token. Read through bakerySettingsOf(). */
  baking?: Partial<BakerySettings>;
}

export const CROSS_SELL_RULES = ["scoop_addon", "groom_to_daycare", "boarding_groom"] as const;
export type CrossSellRule = (typeof CROSS_SELL_RULES)[number];

export const DEFAULT_SETTINGS: BusinessSettings = {
  minLeadMin: 120,
  maxAdvanceDays: 90,
  slotStepMin: 15,
  cancelWindowHours: 24,
  cancelFeePct: 50,
  depositPct: 0,
  autoConfirm: true,
  daycareCapacity: 20,
  boardingCheckInMin: 9 * 60,
  boardingCheckOutMin: 11 * 60,
  taxPct: 0,
  noShowFeePct: 50,
  reminderHours: 24,
  reviewRequests: true,
  rebookWeeks: 6,
  vaccineAlerts: true,
  abandonedRecovery: true,
  aiReceptionist: false,
  autoDispatch: true,
  googleBooking: false,
  waitlistOfferMinutes: 15,
  aiInstructions: "",
  aiAutonomy: "suggest",
  autopilot: { morningPlan: false, inboxTriage: false, reviewReplies: false, weeklyReport: false },
  scoopBilling: "per_visit",
  leadAutoReply: true,
  winBack: true,
  invoiceReminders: true,
  crossSells: {},
  missedCallTextBack: true,
};
export type FullSettings = Required<BusinessSettings>;
export const settingsOf = (b: { settings: BusinessSettings }): FullSettings => ({ ...DEFAULT_SETTINGS, ...b.settings }) as FullSettings;

export const businesses = pgTable("businesses", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  kind: businessKindEnum("kind").notNull().default("salon"),
  /** Which trade this business is in (packages/core/src/industries.ts): wording, starter services, site and AI copy. */
  industry: text("industry").notNull().default("pets"),
  careTypes: careTypeEnum("care_types").array().notNull().default(sql`'{grooming}'::care_type[]`),
  timezone: text("timezone").notNull(),
  description: text("description").notNull().default(""),
  phone: text("phone"),
  email: text("email"),
  address: text("address"),
  city: text("city"),
  region: text("region"),
  postalCode: text("postal_code"),
  country: text("country").notNull().default("US"),
  lat: real("lat"),
  lng: real("lng"),
  /** Shown in marketplace search. */
  listed: boolean("listed").notNull().default(false),
  settings: jsonb("settings").$type<BusinessSettings>().notNull().default(DEFAULT_SETTINGS),
  // Stripe Connect (payouts to the business)
  stripeAccountId: text("stripe_account_id"),
  chargesEnabled: boolean("charges_enabled").notNull().default(false),
  // Stripe Billing (the business's subscription to the platform)
  plan: text("plan").notNull().default("trial"),
  subscriptionStatus: text("subscription_status").notNull().default("trialing"),
  trialEndsAt: ts("trial_ends_at"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  ratingAvg: real("rating_avg"),
  ratingCount: integer("rating_count").notNull().default(0),
  /** Phase 6: locations of one company / franchise roll up to an organization. */
  orgId: uuid("org_id").references((): AnyPgColumn => organizations.id, { onDelete: "set null" }),
  /** Stripe Terminal location for card readers. */
  terminalLocationId: text("terminal_location_id"),
  /** QuickBooks Online connection. */
  qbo: jsonb("qbo").$type<{ realmId: string; accessToken: string; refreshToken: string; expiresAt: number; syncedThrough?: string; lastError?: string; via?: "composio" } | null>(),
  /** Instant website (/s/<slug>). Unset fields fall back to copy written from the business's own data. */
  site: jsonb("site").$type<SiteConfig>().notNull().default({}),
  /** The business's own Twilio number (calls and texts). Calls ring forwardTo; missed ones get a text back. */
  twilioNumber: text("twilio_number").unique(),
  twilioNumberSid: text("twilio_number_sid"),
  /** Extra texts and AI messages bought in packs. Used after the month's plan limit; they don't expire. */
  credits: jsonb("credits").$type<{ sms: number; ai: number }>().notNull().default({ sms: 0, ai: 0 }),
  /**
   * Bring-your-own AI (Growth and Pro): the business's own provider key, encrypted with SECRETS_KEY. When it's set and
   * working, the business's AI runs on it and doesn't count against Furwell's AI limits.
   */
  aiProvider: jsonb("ai_provider").$type<{ provider: "openai" | "anthropic" | "openrouter"; model: string; keyEnc: string; last4: string; status: "ok" | "error"; error?: string | null; checkedAt: string } | null>(),
  forwardTo: text("forward_to"),
  createdAt: createdAt(),
});

export interface SiteConfig {
  published?: boolean;
  headline?: string;
  subhead?: string;
  about?: string;
  brandColor?: string;
  logoUrl?: string | null;
  heroImageUrl?: string | null;
  showPricing?: boolean;
  showReviews?: boolean;
  showArea?: boolean;
  faq?: { q: string; a: string }[];
  generatedAt?: string;
  /** Optional ad/analytics tags the owner adds (validated formats only). */
  ga4Id?: string | null;
  metaPixelId?: string | null;
  /** Up to 12 photos, plus before/after pairs. URLs from /files uploads. */
  gallery?: { url: string; caption?: string }[];
  beforeAfter?: { before: string; after: string; caption?: string }[];
  showGallery?: boolean;
}

export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: roleEnum("role").notNull(),
    staffId: uuid("staff_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("memberships_business_user").on(t.businessId, t.userId)],
);

export const invites = pgTable("invites", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: roleEnum("role").notNull(),
  staffId: uuid("staff_id"),
  acceptedAt: ts("accepted_at"),
  createdAt: createdAt(),
});

export const locations = pgTable(
  "locations",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address"),
    lat: real("lat"),
    lng: real("lng"),
    /** Mobile businesses: a van base (start/end of the route). */
    isMobileBase: boolean("is_mobile_base").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("locations_business_idx").on(t.businessId)],
);

/* ----------------------------------- staff ------------------------------------ */

export const staff = pgTable(
  "staff",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    title: text("title").notNull().default("Groomer"),
    color: text("color").notNull().default("#4f46e5"),
    bio: text("bio").notNull().default(""),
    bookableOnline: boolean("bookable_online").notNull().default(true),
    active: boolean("active").notNull().default(true),
    commissionPct: integer("commission_pct").notNull().default(0),
    /** Mobile: the van this person drives, and where their route starts and ends. */
    vehicle: text("vehicle"),
    /** Hourly wage in cents for the time clock (0 = commission only). */
    hourlyRate: integer("hourly_rate").notNull().default(0),
    baseAddress: text("base_address"),
    baseLat: real("base_lat"),
    baseLng: real("base_lng"),
    createdAt: createdAt(),
  },
  (t) => [index("staff_business_idx").on(t.businessId)],
);

export const staffHours = pgTable(
  "staff_hours",
  {
    id: id(),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(), // 0 = Sunday
    startMin: integer("start_min").notNull(),
    endMin: integer("end_min").notNull(),
  },
  (t) => [index("staff_hours_staff_idx").on(t.staffId)],
);

export const staffTimeOff = pgTable(
  "staff_time_off",
  {
    id: id(),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    reason: text("reason").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("staff_time_off_staff_idx").on(t.staffId, t.startsAt)],
);

/* --------------------------------- services ----------------------------------- */

export type SizeMap = Record<"small" | "medium" | "large" | "giant", number>;

export const services = pgTable(
  "services",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    careType: careTypeEnum("care_type").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    category: text("category").notNull().default("Services"),
    /** Grooming: minutes per size. */
    duration: jsonb("duration").$type<SizeMap>().notNull(),
    /** Grooming: per visit. Boarding: per night. Daycare: per day. Cents. */
    price: jsonb("price").$type<SizeMap>().notNull(),
    bufferMin: integer("buffer_min").notNull().default(0),
    /** Scoop: how often the visit repeats (once, weekly, biweekly, twice_weekly, every_4_weeks, monthly). Price tiers are 1/2/3/4 dogs. */
    frequency: text("frequency"),
    /** Add-ons attach to a main service and can't be booked alone. */
    isAddon: boolean("is_addon").notNull().default(false),
    /** Rentals: how many of this item the business owns. */
    stock: integer("stock").notNull().default(1),
    photoUrl: text("photo_url"),
    /** Event items: what one of these uses, for the shopping list ("11 in balloon, blush" × 40). */
    materials: jsonb("materials").$type<Material[]>().notNull().default([]),
    /** Bakery menu: choices with prices, blocked combinations, most per day (0 = no limit). */
    options: jsonb("options").$type<OptionGroup[]>().notNull().default([]),
    rules: jsonb("rules").$type<OptionRule[]>().notNull().default([]),
    dailyLimit: integer("daily_limit").notNull().default(0),
    /** Custom design: the menu shows "Request a quote" instead of add to cart. */
    customQuote: boolean("custom_quote").notNull().default(false),
    /** Can be ordered as a weekly or every-other-week pickup. */
    subscribable: boolean("subscribable").notNull().default(false),
    /** Costing: which recipe, how many of its yield units one of these uses, extra minutes, packaging (cents). */
    recipeId: uuid("recipe_id"),
    recipeQty: real("recipe_qty").notNull().default(1),
    laborMin: integer("labor_min").notNull().default(0),
    packagingCost: integer("packaging_cost").notNull().default(0),
    /** Net weight for labels. */
    netWeight: text("net_weight"),
    bookableOnline: boolean("bookable_online").notNull().default(true),
    active: boolean("active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("services_business_idx").on(t.businessId, t.careType)],
);

export const serviceStaff = pgTable(
  "service_staff",
  {
    serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.staffId] })],
);

export const lodgingUnits = pgTable(
  "lodging_units",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("kennel"), // kennel | run | suite
    maxSize: petSizeEnum("max_size").notNull().default("giant"),
    capacity: integer("capacity").notNull().default(1),
    active: boolean("active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [index("lodging_business_idx").on(t.businessId)],
);

/* ------------------------------- clients & pets -------------------------------- */

export const clients = pgTable(
  "clients",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull().default(""),
    email: text("email"),
    phone: text("phone"),
    address: text("address"),
    zip: text("zip"),
    lat: real("lat"),
    lng: real("lng"),
    /** Mobile visits and yard service: how to get in, where the dogs are. */
    gateCode: text("gate_code"),
    /** Card on file (Stripe customer on the platform account). */
    stripeCustomerId: text("stripe_customer_id"),
    /** Replied STOP: no texts at all. */
    smsOptOut: boolean("sms_opt_out").notNull().default(false),
    accessNotes: text("access_notes").notNull().default(""),
    notes: text("notes").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    source: bookingSourceEnum("source").notNull().default("staff"),
    marketingOptIn: boolean("marketing_opt_in").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("clients_business_idx").on(t.businessId),
    uniqueIndex("clients_business_user").on(t.businessId, t.userId),
    index("clients_business_email").on(t.businessId, t.email),
  ],
);

export interface Vaccine {
  name: string;
  expiresOn: string; // YYYY-MM-DD
  documentUrl?: string;
}

export const pets = pgTable(
  "pets",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    species: text("species").notNull().default("dog"),
    breed: text("breed").notNull().default(""),
    weightLb: real("weight_lb"),
    size: petSizeEnum("size").notNull().default("medium"),
    sex: text("sex"),
    birthdate: date("birthdate"),
    coat: text("coat"),
    temperament: jsonb("temperament").$type<Record<string, string>>().notNull().default({}),
    behaviorFlags: text("behavior_flags").array().notNull().default(sql`'{}'::text[]`),
    medicalNotes: text("medical_notes").notNull().default(""),
    groomingNotes: text("grooming_notes").notNull().default(""),
    vaccines: jsonb("vaccines").$type<Vaccine[]>().notNull().default([]),
    photoUrl: text("photo_url"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("pets_client_idx").on(t.clientId), index("pets_business_idx").on(t.businessId)],
);

/* -------------------------------- appointments --------------------------------- */

export const appointments = pgTable(
  "appointments",
  {
    id: id(),
    ref: text("ref").notNull().unique(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "restrict" }),
    careType: careTypeEnum("care_type").notNull(),
    status: apptStatusEnum("status").notNull().default("confirmed"),
    source: bookingSourceEnum("source").notNull(),
    // grooming
    staffId: uuid("staff_id").references(() => staff.id, { onDelete: "set null" }),
    startsAt: ts("starts_at"),
    endsAt: ts("ends_at"),
    /** endsAt + service buffer: what the double-booking constraint checks. */
    heldUntil: ts("held_until"),
    // boarding (check-in/out dates) and daycare (checkIn = the day)
    unitId: uuid("unit_id").references(() => lodgingUnits.id, { onDelete: "set null" }),
    checkIn: date("check_in"),
    checkOut: date("check_out"),
    petCount: integer("pet_count").notNull().default(1),
    // money (cents)
    subtotal: integer("subtotal").notNull(),
    platformFee: integer("platform_fee").notNull().default(0),
    depositDue: integer("deposit_due").notNull().default(0),
    amountPaid: integer("amount_paid").notNull().default(0),
    paymentStatus: paymentStatusEnum("payment_status").notNull().default("unpaid"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    cancellationFee: integer("cancellation_fee").notNull().default(0),
    customerNotes: text("customer_notes").notNull().default(""),
    staffNotes: text("staff_notes").notNull().default(""),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
    // routing (mobile grooming and scoop)
    planId: uuid("plan_id").references((): AnyPgColumn => recurringPlans.id, { onDelete: "set null" }),
    /** Order in the day's route for visits with no fixed time (scoop). */
    routeOrder: integer("route_order"),
    enRouteAt: ts("en_route_at"),
    etaAt: ts("eta_at"),
    completedAt: ts("completed_at"),
    /** Scoop: photo of the clean yard / closed gate. */
    proofPhotoUrl: text("proof_photo_url"),
    /** Repeat bookings ("every 6 weeks") share the first visit's id. */
    seriesId: uuid("series_id"),
    // rentals: where it's delivered, what the customer told us, and the delivery/pickup run
    address: text("address"),
    lat: real("lat"),
    lng: real("lng"),
    deliveryFee: integer("delivery_fee").notNull().default(0),
    damageWaiver: integer("damage_waiver").notNull().default(0),
    details: jsonb("details").$type<Record<string, string | string[]>>(),
    deliveredAt: ts("delivered_at"),
    pickedUpAt: ts("picked_up_at"),
    /** Events: a takedown visit points at its install. */
    parentId: uuid("parent_id").references((): AnyPgColumn => appointments.id, { onDelete: "cascade" }),
    /** Events: latest the install can finish (local minutes on the event day). */
    readyByMin: integer("ready_by_min"),
    /** Bakery orders: the pickup window, the drop it came from, pickup or delivery, and the weekly plan. */
    windowId: uuid("window_id"),
    dropId: uuid("drop_id"),
    fulfillment: text("fulfillment"),
    pickupPlanId: uuid("pickup_plan_id"),
    promoCode: text("promo_code"),
    promoDiscount: integer("promo_discount").notNull().default(0),
    /** Why auto-dispatch picked this groomer/tech. */
    assignReason: text("assign_reason"),
    /** Reserve with Google booking id, when booked through Google. */
    googleBookingId: text("google_booking_id"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("appts_business_starts").on(t.businessId, t.startsAt),
    index("appts_business_checkin").on(t.businessId, t.checkIn),
    index("appts_client").on(t.clientId),
    index("appts_staff_starts").on(t.staffId, t.startsAt),
    uniqueIndex("appts_plan_day").on(t.planId, t.checkIn).where(sql`plan_id is not null`),
  ],
);

export const appointmentItems = pgTable(
  "appointment_items",
  {
    id: id(),
    appointmentId: uuid("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }),
    /** Null for visits priced per yard (scoop), not per pet. */
    petId: uuid("pet_id").references(() => pets.id, { onDelete: "restrict" }),
    serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    unitPrice: integer("unit_price").notNull(),
    quantity: integer("quantity").notNull().default(1),
    amount: integer("amount").notNull(),
    durationMin: integer("duration_min").notNull().default(0),
    /** Bakery: the choices made (size, flavor…), as labels for tickets and as keys for re-ordering. */
    options: jsonb("options").$type<{ labels: string[]; chosen: Chosen }>(),
  },
  (t) => [index("appt_items_appt").on(t.appointmentId)],
);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    appointmentId: uuid("appointment_id").references(() => appointments.id, { onDelete: "set null" }),
    kind: text("kind").notNull(), // charge | deposit | tip | refund | fee
    amount: integer("amount").notNull(),
    platformFee: integer("platform_fee").notNull().default(0),
    stripeId: text("stripe_id"),
    status: text("status").notNull(),
    invoiceId: uuid("invoice_id"),
    /** card | card_on_file | cash | check | package | other */
    method: text("method").notNull().default("card"),
    /** Tips go to this staff member. */
    staffId: uuid("staff_id"),
    createdAt: createdAt(),
  },
  (t) => [index("payments_business_idx").on(t.businessId, t.createdAt)],
);

export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    appointmentId: uuid("appointment_id").notNull().unique().references(() => appointments.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    body: text("body").notNull().default(""),
    reply: text("reply"),
    repliedAt: ts("replied_at"),
    createdAt: createdAt(),
  },
  (t) => [index("reviews_business_idx").on(t.businessId, t.createdAt)],
);

/** Idempotency for Stripe webhooks. */
export const webhookEvents = pgTable("webhook_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  receivedAt: createdAt(),
});

/* ---------------------------------- Phase 2: routing ---------------------------------- */

/** Where a mobile business works and on which days. Matched by ZIP or by a radius. */
export const serviceZones = pgTable(
  "service_zones",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull().default("#2563eb"),
    /** 0 = Sunday … 6 = Saturday. Empty = every day. */
    weekdays: integer("weekdays").array().notNull().default(sql`'{}'::int[]`),
    zips: text("zips").array().notNull().default(sql`'{}'::text[]`),
    centerLat: real("center_lat"),
    centerLng: real("center_lng"),
    radiusKm: real("radius_km"),
    /** Default tech/van for visits in this area. */
    staffId: uuid("staff_id").references(() => staff.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("zones_business_idx").on(t.businessId)],
);

/** A repeating service: weekly yard cleanups, every-6-weeks grooms. Visits are generated ahead from it. */
export const recurringPlans = pgTable(
  "recurring_plans",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "restrict" }),
    careType: careTypeEnum("care_type").notNull(),
    staffId: uuid("staff_id").references(() => staff.id, { onDelete: "set null" }),
    frequency: text("frequency").notNull(),
    weekdays: integer("weekdays").array().notNull().default(sql`'{}'::int[]`),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    dogCount: integer("dog_count").notNull().default(1),
    pricePerVisit: integer("price_per_visit").notNull(),
    status: text("status").notNull().default("active"), // active | paused | cancelled
    /** per_visit = card charged when each visit is done; monthly = one charge on the 1st for last month; manual = staff bill it. */
    billing: text("billing").notNull().default("per_visit"),
    statusChangedAt: ts("status_changed_at"),
    cancelReason: text("cancel_reason"),
    source: bookingSourceEnum("source").notNull().default("staff"),
    notes: text("notes").notNull().default(""),
    generatedThrough: date("generated_through"),
    createdAt: createdAt(),
  },
  (t) => [index("plans_business_idx").on(t.businessId, t.status), index("plans_client_idx").on(t.clientId)],
);

/* ---------------------------------- Phase 3: CRM ---------------------------------- */

/** Every text and email to or from a client or lead: the two-way inbox. */
export const messages = pgTable(
  "messages",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id"),
    direction: text("direction").notNull(), // in | out
    channel: text("channel").notNull(), // sms | email | web
    address: text("address"), // the client's phone/email
    body: text("body").notNull(),
    status: text("status").notNull().default("sent"), // sent | logged (no provider) | failed | received
    /** What sent it: manual, campaign:<id>, reminder, review, rebook, vaccine, recovery, ai, on_my_way… */
    source: text("source").notNull().default("manual"),
    sentByUserId: uuid("sent_by_user_id"),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("messages_business_idx").on(t.businessId, t.createdAt), index("messages_client_idx").on(t.clientId, t.createdAt)],
);

/** Makes automations idempotent: one row per (business, key) that has been sent. */
export const sentNotifications = pgTable(
  "sent_notifications",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sent_notifications_key").on(t.businessId, t.key)],
);

export const agreements = pgTable("agreements", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  body: text("body").notNull(),
  /** Care types that need it signed before booking online. Empty = optional. */
  requiredFor: careTypeEnum("required_for").array().notNull().default(sql`'{}'::care_type[]`),
  version: integer("version").notNull().default(1),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/* ---------------------------------- bakery ---------------------------------- */

/** A repeating pickup (or delivery) time: "Saturdays 9–11 at the porch". */
export const pickupWindows = pgTable("pickup_windows", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  location: text("location").notNull().default(""),
  weekdays: integer("weekdays").array().notNull(),
  startMin: integer("start_min").notNull(),
  endMin: integer("end_min").notNull(),
  /** Most orders per window per day (0 = no limit). */
  capacity: integer("capacity").notNull().default(0),
  /** Orders close this many hours before the window starts. */
  cutoffHours: integer("cutoff_hours").notNull().default(24),
  delivery: boolean("delivery").notNull().default(false),
  /** Only offered in drops, not the everyday menu. */
  dropsOnly: boolean("drops_only").notNull().default(false),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
}, (t) => [index("pickup_windows_business").on(t.businessId)]);

/** A bake-day release: a menu with set quantities that opens and closes at set times. */
export const drops = pgTable("drops", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  coverUrl: text("cover_url"),
  opensAt: ts("opens_at").notNull(),
  closesAt: ts("closes_at").notNull(),
  pickupDate: date("pickup_date").notNull(),
  windowIds: uuid("window_ids").array().notNull().default(sql`'{}'::uuid[]`),
  /** Most items one customer can buy in this drop (0 = no limit). */
  perCustomer: integer("per_customer").notNull().default(0),
  announcedAt: ts("announced_at"),
  published: boolean("published").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [index("drops_business").on(t.businessId, t.opensAt)]);

export const dropItems = pgTable("drop_items", {
  id: id(),
  dropId: uuid("drop_id").notNull().references(() => drops.id, { onDelete: "cascade" }),
  serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  /** How many are for sale (0 = no limit). */
  quantity: integer("quantity").notNull().default(0),
  sort: integer("sort").notNull().default(0),
}, (t) => [uniqueIndex("drop_items_unique").on(t.dropId, t.serviceId)]);

/** "Text me if one frees up": offered in order when a sold-out item comes back. */
export const dropWaitlist = pgTable("drop_waitlist", {
  id: id(),
  dropId: uuid("drop_id").notNull().references(() => drops.id, { onDelete: "cascade" }),
  serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  notifiedAt: ts("notified_at"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("drop_waitlist_unique").on(t.dropId, t.serviceId, t.clientId)]);

export const ingredients = pgTable("ingredients", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** What you buy: 25 lb for $18.99. */
  purchaseQty: real("purchase_qty").notNull(),
  purchaseUnit: text("purchase_unit").notNull(),
  purchasePrice: integer("purchase_price").notNull(),
  /** For cups ↔ grams. */
  gramsPerCup: real("grams_per_cup"),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  /** On hand, in the purchase unit. null = not tracked. */
  stockQty: real("stock_qty"),
  lowStockQty: real("low_stock_qty"),
  createdAt: createdAt(),
}, (t) => [index("ingredients_business").on(t.businessId)]);

export const recipes = pgTable("recipes", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  yieldQty: real("yield_qty").notNull(),
  /** pieces | servings | batch | g | oz… */
  yieldUnit: text("yield_unit").notNull().default("pieces"),
  laborMin: integer("labor_min").notNull().default(0),
  lines: jsonb("lines").$type<RecipeLine[]>().notNull().default([]),
  notes: text("notes").notNull().default(""),
  createdAt: createdAt(),
}, (t) => [index("recipes_business").on(t.businessId)]);

export const expenses = pgTable("expenses", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  amount: integer("amount").notNull(),
  category: text("category").notNull().default("Ingredients"),
  note: text("note").notNull().default(""),
  /** A purchase of this ingredient (updates its price and stock). */
  ingredientId: uuid("ingredient_id").references(() => ingredients.id, { onDelete: "set null" }),
  qty: real("qty"),
  createdAt: createdAt(),
}, (t) => [index("expenses_business").on(t.businessId, t.date)]);

/** A weekly bread share and the like: an order made automatically for each pickup. */
export const pickupPlans = pgTable("pickup_plans", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  quantity: integer("quantity").notNull().default(1),
  chosen: jsonb("chosen").$type<Chosen>().notNull().default({}),
  windowId: uuid("window_id").notNull().references(() => pickupWindows.id, { onDelete: "cascade" }),
  /** weekly | biweekly */
  frequency: text("frequency").notNull().default("weekly"),
  startDate: date("start_date").notNull(),
  pricePerPickup: integer("price_per_pickup").notNull(),
  status: text("status").notNull().default("active"), // active | paused | cancelled
  createdAt: createdAt(),
}, (t) => [index("pickup_plans_business").on(t.businessId, t.status)]);

/* ----------------------------------- quotes ----------------------------------- */

/** A custom price the customer approves: 1–3 options, each a list of lines. Accepting one books the job. */
export const quotes = pgTable(
  "quotes",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    number: integer("number").notNull(),
    /** Unguessable link for the customer's quote page. */
    token: text("token").notNull().unique(),
    status: text("status").notNull().default("draft"), // draft | sent | viewed | accepted | declined | expired
    title: text("title").notNull().default(""),
    eventDate: date("event_date"),
    /** Local minutes on the event day: earliest install start and when it must be done. */
    installFromMin: integer("install_from_min"),
    readyByMin: integer("ready_by_min"),
    takedown: boolean("takedown").notNull().default(false),
    takedownDate: date("takedown_date"),
    takedownFromMin: integer("takedown_from_min"),
    venue: text("venue").notNull().default(""),
    venueAddress: text("venue_address"),
    lat: real("lat"),
    lng: real("lng"),
    message: text("message").notNull().default(""),
    /** What the customer told us (event type, colors, guests, budget…). */
    details: jsonb("details").$type<Record<string, string | string[]>>().notNull().default({}),
    /** Inspiration photos (file URLs). */
    photos: text("photos").array().notNull().default(sql`'{}'::text[]`),
    discount: integer("discount").notNull().default(0),
    taxPct: real("tax_pct").notNull().default(0),
    depositPct: integer("deposit_pct").notNull().default(50),
    validUntil: date("valid_until"),
    sentAt: ts("sent_at"),
    viewedAt: ts("viewed_at"),
    acceptedAt: ts("accepted_at"),
    declinedAt: ts("declined_at"),
    acceptedOptionId: uuid("accepted_option_id"),
    appointmentId: uuid("appointment_id").references(() => appointments.id, { onDelete: "set null" }),
    aiDrafted: boolean("ai_drafted").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("quotes_business_idx").on(t.businessId, t.status), uniqueIndex("quotes_number").on(t.businessId, t.number)],
);

export const quoteOptions = pgTable(
  "quote_options",
  {
    id: id(),
    quoteId: uuid("quote_id").notNull().references(() => quotes.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    lines: jsonb("lines").$type<OfferLine[]>().notNull().default([]),
    photoUrl: text("photo_url"),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [index("quote_options_quote").on(t.quoteId)],
);

export const agreementSignatures = pgTable(
  "agreement_signatures",
  {
    id: id(),
    agreementId: uuid("agreement_id").notNull().references(() => agreements.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    signedName: text("signed_name").notNull(),
    ip: text("ip"),
    signedAt: createdAt(),
  },
  (t) => [uniqueIndex("agreement_sig_unique").on(t.agreementId, t.clientId, t.version)],
);

/** "Pupdate" sent after a visit: photos, how it went, when to come back. Public by unguessable token. */
export const reportCards = pgTable(
  "report_cards",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    appointmentId: uuid("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }),
    petId: uuid("pet_id").references(() => pets.id, { onDelete: "set null" }),
    token: text("token").notNull().unique(),
    mood: text("mood"), // great | good | nervous | difficult
    notes: text("notes").notNull().default(""),
    photos: text("photos").array().notNull().default(sql`'{}'::text[]`),
    checklist: jsonb("checklist").$type<Record<string, boolean>>().notNull().default({}),
    nextVisitWeeks: integer("next_visit_weeks"),
    sentAt: ts("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [index("report_cards_appt_idx").on(t.appointmentId)],
);

export const leads = pgTable(
  "leads",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    source: text("source").notNull().default("web"), // web | phone | referral | ai | other
    status: text("status").notNull().default("new"), // new | contacted | won | lost
    interest: text("interest").notNull().default(""),
    notes: text("notes").notNull().default(""),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("leads_business_idx").on(t.businessId, t.status)],
);

/** Started-but-not-finished online bookings, for recovery nudges. */
export const bookingDrafts = pgTable(
  "booking_drafts",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    summary: text("summary").notNull().default(""),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    bookedAt: ts("booked_at"),
    nudgedAt: ts("nudged_at"),
    nudges: integer("nudges").notNull().default(0),
    /** Where to send them back to (defaults to the booking page). */
    resumePath: text("resume_path"),
  },
  (t) => [uniqueIndex("booking_drafts_user").on(t.businessId, t.userId)],
);

export const campaigns = pgTable("campaigns", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  body: text("body").notNull(),
  segment: jsonb("segment").$type<Record<string, unknown>>().notNull().default({}),
  sentCount: integer("sent_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  sentAt: ts("sent_at"),
  createdAt: createdAt(),
});

/* -------------------------------- Phase 4: checkout -------------------------------- */

export const products = pgTable("products", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sku: text("sku"),
  price: integer("price").notNull(),
  cost: integer("cost").notNull().default(0),
  stock: integer("stock").notNull().default(0),
  lowStock: integer("low_stock").notNull().default(3),
  taxable: boolean("taxable").notNull().default(true),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/** Prepaid bundles, e.g. "5 full grooms for the price of 4". */
export const packages = pgTable("packages", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  price: integer("price").notNull(),
  items: jsonb("items").$type<{ serviceId: string; qty: number }[]>().notNull(),
  validDays: integer("valid_days").notNull().default(365),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const clientPackages = pgTable(
  "client_packages",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    packageId: uuid("package_id").notNull().references(() => packages.id, { onDelete: "restrict" }),
    credits: jsonb("credits").$type<Record<string, number>>().notNull(),
    expiresOn: date("expires_on").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("client_packages_client_idx").on(t.clientId)],
);

export const membershipPlans = pgTable("membership_plans", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  monthlyPrice: integer("monthly_price").notNull(),
  /** Off every service and retail item while active. */
  discountPct: integer("discount_pct").notNull().default(0),
  includedServiceId: uuid("included_service_id").references(() => services.id, { onDelete: "set null" }),
  includedPerMonth: integer("included_per_month").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const clientMemberships = pgTable(
  "client_memberships",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    planId: uuid("plan_id").notNull().references(() => membershipPlans.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("active"), // active | past_due | cancelled
    periodEnd: date("period_end").notNull(),
    creditsLeft: integer("credits_left").notNull().default(0),
    /** Failed renewals in a row; retried on day 3 and 7, cancelled after the third failure. */
    failedAttempts: integer("failed_attempts").notNull().default(0),
    retryOn: date("retry_on"),
    /** Open invoice the client can pay by link to catch up. */
    pastDueInvoiceId: uuid("past_due_invoice_id"),
    createdAt: createdAt(),
  },
  (t) => [index("client_memberships_client_idx").on(t.clientId)],
);

export interface InvoiceLine { kind: "service" | "product" | "package" | "membership" | "fee" | "custom"; refId?: string | null; name: string; qty: number; unitPrice: number; amount: number; taxable: boolean; staffId?: string | null; packageCredit?: boolean }

export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    appointmentId: uuid("appointment_id").references(() => appointments.id, { onDelete: "set null" }),
    number: integer("number").notNull(),
    token: text("token").notNull().unique(),
    lines: jsonb("lines").$type<InvoiceLine[]>().notNull().default([]),
    subtotal: integer("subtotal").notNull().default(0),
    discount: integer("discount").notNull().default(0),
    tax: integer("tax").notNull().default(0),
    tip: integer("tip").notNull().default(0),
    tipStaffId: uuid("tip_staff_id"),
    total: integer("total").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    status: text("status").notNull().default("open"), // draft | open | paid | void
    note: text("note").notNull().default(""),
    dueDate: date("due_date"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    /** Auto-billed (yard plans): charged to the card on file, retried 3 and 7 days later. */
    autopay: boolean("autopay").notNull().default(false),
    attempts: integer("attempts").notNull().default(0),
    retryOn: date("retry_on"),
    /** Monthly invoices cover several visits. */
    appointmentIds: uuid("appointment_ids").array().notNull().default(sql`'{}'::uuid[]`),
    paidAt: ts("paid_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invoices_number").on(t.businessId, t.number), index("invoices_client_idx").on(t.clientId)],
);

/* ------------------------------ Phase 6: scale & AI ------------------------------ */

export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
});

export const orgMembers = pgTable(
  "org_members",
  {
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("admin"), // admin (full access to every location) | viewer (reports only)
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] })],
);

/** AI receptionist threads (web chat or SMS). */
export const aiConversations = pgTable("ai_conversations", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  channel: text("channel").notNull().default("web"),
  contact: text("contact"),
  turns: jsonb("turns").$type<{ role: "user" | "assistant"; content: unknown }[]>().notNull().default([]),
  outcome: text("outcome"), // booked | lead | handoff
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/* ------------------------------- Parity: promos & gift cards ------------------------------- */

export const promoCodes = pgTable(
  "promo_codes",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    kind: text("kind").notNull(), // percent | amount
    value: integer("value").notNull(), // % or cents
    serviceIds: uuid("service_ids").array().notNull().default(sql`'{}'::uuid[]`),
    firstVisitOnly: boolean("first_visit_only").notNull().default(false),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    maxUses: integer("max_uses"),
    uses: integer("uses").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("promo_codes_code").on(t.businessId, t.code)],
);

export const giftCards = pgTable(
  "gift_cards",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    code: text("code").notNull().unique(),
    initial: integer("initial").notNull(),
    balance: integer("balance").notNull(),
    status: text("status").notNull().default("pending"), // pending (awaiting payment) | active | void
    purchaserEmail: text("purchaser_email"),
    recipientName: text("recipient_name"),
    recipientEmail: text("recipient_email"),
    message: text("message").notNull().default(""),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    createdAt: createdAt(),
  },
  (t) => [index("gift_cards_business_idx").on(t.businessId)],
);

/* ------------------------------------- Parity: waitlist ------------------------------------- */

export const waitlistEntries = pgTable(
  "waitlist_entries",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    petIds: uuid("pet_ids").array().notNull(),
    serviceIds: uuid("service_ids").array().notNull(),
    staffId: uuid("staff_id"),
    dateFrom: date("date_from").notNull(),
    dateTo: date("date_to").notNull(),
    partOfDay: text("part_of_day").notNull().default("any"), // any | morning | afternoon
    status: text("status").notNull().default("waiting"), // waiting | offered | booked | cancelled | expired
    offer: jsonb("offer").$type<{ start: string; staffId: string } | null>(),
    offerExpiresAt: ts("offer_expires_at"),
    declined: jsonb("declined").$type<string[]>().notNull().default([]),
    appointmentId: uuid("appointment_id"),
    createdAt: createdAt(),
  },
  (t) => [index("waitlist_business_idx").on(t.businessId, t.status)],
);

/* --------------------------------- Parity: boarding care --------------------------------- */

export const careItems = pgTable(
  "care_items",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    petId: uuid("pet_id").notNull().references(() => pets.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // feeding | medication
    name: text("name").notNull(), // "Kibble (own)", "Apoquel"
    amount: text("amount").notNull().default(""), // "1 cup", "16mg"
    instructions: text("instructions").notNull().default(""),
    times: integer("times").array().notNull(), // minutes after midnight
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("care_items_pet_idx").on(t.petId)],
);

export const careLogs = pgTable(
  "care_logs",
  {
    id: id(),
    careItemId: uuid("care_item_id").notNull().references(() => careItems.id, { onDelete: "cascade" }),
    appointmentId: uuid("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    slot: integer("slot").notNull(),
    outcome: text("outcome").notNull(), // given | refused | skipped
    note: text("note").notNull().default(""),
    byUserId: uuid("by_user_id"),
    byName: text("by_name"),
    at: createdAt(),
  },
  (t) => [uniqueIndex("care_logs_unique").on(t.careItemId, t.appointmentId, t.day, t.slot)],
);

/* --------------------------------------- Parity: push --------------------------------------- */

export const pushTokens = pgTable("push_tokens", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  platform: text("platform").notNull().default("ios"),
  /** customer | staff: which app mode registered it */
  audience: text("audience").notNull().default("customer"),
  createdAt: createdAt(),
});

/* ------------------------------- Parity: shifts & time clock ------------------------------- */

export const shifts = pgTable(
  "shifts",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    role: text("role").notNull().default(""),
    note: text("note").notNull().default(""),
    published: boolean("published").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("shifts_business_idx").on(t.businessId, t.startsAt)],
);

export const timeOffRequests = pgTable("time_off_requests", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  reason: text("reason").notNull().default(""),
  status: text("status").notNull().default("pending"), // pending | approved | denied
  decidedByUserId: uuid("decided_by_user_id"),
  createdAt: createdAt(),
});

export const timeEntries = pgTable(
  "time_entries",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    clockIn: ts("clock_in").notNull(),
    clockOut: ts("clock_out"),
    breakMin: integer("break_min").notNull().default(0),
    breakStartedAt: ts("break_started_at"),
    lat: real("lat"),
    lng: real("lng"),
    note: text("note").notNull().default(""),
    editedByUserId: uuid("edited_by_user_id"),
    createdAt: createdAt(),
  },
  (t) => [index("time_entries_staff_idx").on(t.staffId, t.clockIn)],
);

/* ------------------------------- AI assistant & MCP ------------------------------- */

/** Personal access tokens for MCP clients (Claude, ChatGPT, Cursor). Stored hashed; scoped to one business. */
export const apiTokens = pgTable("api_tokens", {
  id: id(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  prefix: text("prefix").notNull(),
  scope: text("scope").notNull().default("full"), // read | full
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
  createdAt: createdAt(),
});

/** Assistant conversations (chat panel and autopilot runs). */
export const agentThreads = pgTable(
  "agent_threads",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind").notNull().default("chat"), // chat | autopilot
    title: text("title").notNull().default(""),
    messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("agent_threads_business_idx").on(t.businessId, t.updatedAt)],
);

/** Every action the assistant (or an MCP client) takes or proposes: the activity log and approval queue. */
export const agentActions = pgTable(
  "agent_actions",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id").references(() => agentThreads.id, { onDelete: "set null" }),
    source: text("source").notNull(), // chat | autopilot | mcp
    tool: text("tool").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
    risk: text("risk").notNull(), // read | write | sensitive
    status: text("status").notNull(), // done | pending | running (approved, executing) | rejected | failed
    summary: text("summary").notNull().default(""),
    result: jsonb("result"),
    error: text("error"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    decidedByUserId: uuid("decided_by_user_id"),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("agent_actions_business_idx").on(t.businessId, t.createdAt), index("agent_actions_pending_idx").on(t.businessId, t.status)],
);

/* ------------------------------- Instant site: domains & analytics ------------------------------- */

/** A business's own domain pointed at its Furwell site (attached to the web service through Railway). */
export const siteDomains = pgTable(
  "site_domains",
  {
    id: id(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    domain: text("domain").notNull().unique(),
    providerId: text("provider_id"),
    status: text("status").notNull().default("pending"), // pending | active | failed
    records: jsonb("records").$type<{ type: string; host: string; value: string; ok: boolean }[]>().notNull().default([]),
    error: text("error"),
    verifiedAt: ts("verified_at"),
    checkedAt: ts("checked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("site_domains_business_idx").on(t.businessId)],
);

/** Cookieless site analytics: one row per event, no IPs, no personal data. */
export const siteEvents = pgTable(
  "site_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    at: ts("at").notNull().defaultNow(),
    session: text("session").notNull(),
    type: text("type").notNull(), // view | cta | zip_served | zip_unserved | step | signup | lead
    path: text("path").notNull().default(""),
    step: integer("step"),
    referrer: text("referrer"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    device: text("device"),
  },
  (t) => [index("site_events_business_at_idx").on(t.businessId, t.at)],
);

/** Values the server set up for itself when keys were added (Stripe webhook secrets, plan price, Composio auth configs). */
export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Monthly usage per business (texts, AI messages) for plan limits. One row per business, month and meter. */
export const usageCounters = pgTable(
  "usage_counters",
  {
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    month: text("month").notNull(), // YYYY-MM (UTC)
    meter: text("meter").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.businessId, t.month, t.meter] })],
);
