import { sql } from "drizzle-orm";
import {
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
export const careTypeEnum = pgEnum("care_type", ["grooming", "boarding", "daycare", "scoop"]);
export const petSizeEnum = pgEnum("pet_size", ["small", "medium", "large", "giant"]);
export const businessKindEnum = pgEnum("business_kind", ["salon", "mobile", "facility", "hybrid", "scooper"]);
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
}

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
};

export const businesses = pgTable("businesses", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  kind: businessKindEnum("kind").notNull().default("salon"),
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
  createdAt: createdAt(),
});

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
    source: bookingSourceEnum("source").notNull().default("staff"),
    notes: text("notes").notNull().default(""),
    generatedThrough: date("generated_through"),
    createdAt: createdAt(),
  },
  (t) => [index("plans_business_idx").on(t.businessId, t.status), index("plans_client_idx").on(t.clientId)],
);
