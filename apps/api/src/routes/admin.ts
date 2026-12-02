import { requireFeature, plan as planFor } from "../services/usage.ts";
import { PLANS, tierForLocations, tierForStaff } from "../lib/plans.ts";
import { addDaysIso, isIsoDate, sizeForWeight, zonedToUtc } from "@furwell/core";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import {
  settingsOf,
  appointmentItems,
  appointments,
  businesses,
  clients,
  invites,
  locations,
  lodgingUnits,
  memberships,
  payments,
  pets,
  services,
  serviceStaff,
  staff,
  staffHours,
  staffTimeOff,
  users,
  CROSS_SELL_RULES,
} from "../db/schema.ts";
import { authed, can, hasPermission, member } from "../lib/auth.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { boardingUnits, daycareDays, groomingSlots } from "../services/availability.ts";
import { cancelBooking, createBooking, rescheduleGrooming, setStatus, type Appointment } from "../services/booking.ts";
import { serializeAppointments } from "../services/serialize.ts";
import { ensurePlanVisits, filterSlotsByTravel, locate } from "../services/routing.ts";

const sizeMap = z.object({ small: z.number().int().min(0), medium: z.number().int().min(0), large: z.number().int().min(0), giant: z.number().int().min(0) });
const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const uuid = z.string().uuid();
const careType = z.enum(["grooming", "boarding", "daycare", "scoop", "rental", "event"]);
const bookableCare = z.enum(["grooming", "boarding", "daycare"]);
const petSize = z.enum(["small", "medium", "large", "giant"]);
const csv = <T extends string>(item: z.ZodType<T, string>) =>
  z.string().optional().transform((s) => (s ? s.split(",").filter(Boolean) : [])).pipe(z.array(item));

const settingsPatch = z
  .object({
    minLeadMin: z.number().int().min(0).max(10_080),
    maxAdvanceDays: z.number().int().min(1).max(365),
    slotStepMin: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30), z.literal(60)]),
    cancelWindowHours: z.number().int().min(0).max(168),
    cancelFeePct: z.number().int().min(0).max(100),
    depositPct: z.number().int().min(0).max(100),
    autoConfirm: z.boolean(),
    daycareCapacity: z.number().int().min(0).max(1000),
    boardingCheckInMin: z.number().int().min(0).max(1439),
    boardingCheckOutMin: z.number().int().min(0).max(1439),
    taxPct: z.number().min(0).max(25),
    noShowFeePct: z.number().int().min(0).max(100),
    reminderHours: z.number().int().min(0).max(168),
    reviewRequests: z.boolean(),
    rebookWeeks: z.number().int().min(0).max(52),
    vaccineAlerts: z.boolean(),
    abandonedRecovery: z.boolean(),
    aiReceptionist: z.boolean(),
    aiInstructions: z.string().max(4000),
    aiAutonomy: z.enum(["suggest", "act", "auto"]),
    autopilot: z.object({ morningPlan: z.boolean(), inboxTriage: z.boolean(), reviewReplies: z.boolean(), weeklyReport: z.boolean() }),
    autoDispatch: z.boolean(),
    googleBooking: z.boolean(),
    waitlistOfferMinutes: z.number().int().min(5).max(240),
    scoopBilling: z.enum(["per_visit", "monthly", "manual"]),
    leadAutoReply: z.boolean(),
    winBack: z.boolean(),
    invoiceReminders: z.boolean(),
    missedCallTextBack: z.boolean(),
    crossSells: z.partialRecord(z.enum(CROSS_SELL_RULES), z.object({ enabled: z.boolean(), serviceId: z.string().uuid().nullable().optional() })),
  })
  .partial();

const window = z.object({ weekday: z.number().int().min(0).max(6), start: z.number().int().min(0).max(1440), end: z.number().int().min(0).max(1440) }).refine((w) => w.end > w.start, "end must be after start");

export function adminRoutes(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  r.use("/:businessId", member(deps));

  const one = async <T>(p: Promise<T[]>, what: string) => {
    const [row] = await p;
    if (!row) throw notFound(what);
    return row;
  };

  /* ------------------------------ business & settings ------------------------------ */

  r.get("/:businessId", async (c) => {
    const b = c.get("business");
    const p = planFor(deps, b);
    const { twilioNumberSid: _sid, qbo: _q, aiProvider: ai, ...safe } = b;
    return c.json({ business: { ...safe, qbo: b.qbo ? { connected: true } : null, aiProvider: ai ? { provider: ai.provider, model: ai.model, status: ai.status } : null, settings: settingsOf(b), planInfo: { key: p.key, name: p.name, features: p.features } }, role: c.get("membership").role, staffId: c.get("membership").staffId });
  });

  r.patch("/:businessId", can("business.manage"), async (c) => {
    const p = await body(
      c,
      z
        .object({
          name: z.string().min(2).max(80),
          description: z.string().max(2000),
          phone: z.string().max(30).nullable(),
          email: z.string().email().nullable(),
          address: z.string().max(200).nullable(),
          city: z.string().max(80).nullable(),
          region: z.string().max(80).nullable(),
          postalCode: z.string().max(20).nullable(),
          lat: z.number().min(-90).max(90).nullable(),
          lng: z.number().min(-180).max(180).nullable(),
          timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } }, "unknown timezone"),
          careTypes: z.array(careType).min(1),
          kind: z.enum(["salon", "mobile", "facility", "hybrid", "scooper"]),
          listed: z.boolean(),
          /** The business's own Twilio number (E.164) and where calls to it ring. */
          twilioNumber: z.string().regex(/^\+[1-9]\d{7,14}$/, "Use the +1… format").nullable(),
          forwardTo: z.string().max(30).nullable(),
          settings: settingsPatch,
        })
        .partial(),
    );
    const b = c.get("business");
    if (p.address && p.lat === undefined) Object.assign(p, await locate(deps, { address: [p.address, p.city ?? b.city].filter(Boolean).join(", ") }).then(({ lat, lng }) => ({ lat, lng })));
    const [row] = await db
      .update(businesses)
      .set({ ...p, settings: p.settings ? { ...b.settings, ...p.settings, ...(p.settings.crossSells ? { crossSells: { ...(b.settings.crossSells ?? {}), ...p.settings.crossSells } } : {}) } : undefined })
      .where(eq(businesses.id, b.id))
      .returning();
    const { twilioNumberSid: _s, qbo: _q, aiProvider: _a, ...safe } = row!;
    return c.json({ business: safe });
  });

  /* ------------------------------------ team ------------------------------------ */

  r.get("/:businessId/team", can("calendar.view"), async (c) => {
    const bid = c.get("business").id;
    const [people, hours, links, members, pending] = await Promise.all([
      db.select().from(staff).where(eq(staff.businessId, bid)).orderBy(asc(staff.createdAt)),
      db.select().from(staffHours).innerJoin(staff, eq(staff.id, staffHours.staffId)).where(eq(staff.businessId, bid)),
      db.select().from(serviceStaff).innerJoin(staff, eq(staff.id, serviceStaff.staffId)).where(eq(staff.businessId, bid)),
      db.select({ m: memberships, u: users }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.businessId, bid)),
      db.select().from(invites).where(and(eq(invites.businessId, bid), isNull(invites.acceptedAt))),
    ]);
    return c.json({
      staff: people.map((s) => ({
        ...s,
        hours: hours.filter((h) => h.staff_hours.staffId === s.id).map((h) => ({ weekday: h.staff_hours.weekday, start: h.staff_hours.startMin, end: h.staff_hours.endMin })),
        serviceIds: links.filter((l) => l.service_staff.staffId === s.id).map((l) => l.service_staff.serviceId),
        member: members.find((m) => m.m.staffId === s.id)?.u.email ?? null,
      })),
      members: members.map((m) => ({ id: m.m.id, role: m.m.role, staffId: m.m.staffId, email: m.u.email, name: m.u.name })),
      invites: pending,
    });
  });

  const staffBody = z.object({
    name: z.string().min(1).max(80),
    title: z.string().max(60).optional(),
    color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
    bio: z.string().max(1000).optional(),
    bookableOnline: z.boolean().optional(),
    locationId: uuid.nullable().optional(),
    commissionPct: z.number().int().min(0).max(100).optional(),
    active: z.boolean().optional(),
    hours: z.array(window).optional(),
    vehicle: z.string().max(60).nullable().optional(),
    hourlyRate: z.number().int().min(0).max(100_000).optional(),
    /** Where this person's route starts and ends (home or the van's parking spot). */
    baseAddress: z.string().max(200).nullable().optional(),
    baseLat: z.number().min(-90).max(90).nullable().optional(),
    baseLng: z.number().min(-180).max(180).nullable().optional(),
  });
  const withBase = async <T extends { baseAddress?: string | null; baseLat?: number | null; baseLng?: number | null }>(p: T) => {
    if (!p.baseAddress || p.baseLat !== undefined) return p;
    const g = await locate(deps, { address: p.baseAddress });
    return { ...p, baseLat: g.lat, baseLng: g.lng };
  };

  r.post("/:businessId/staff", can("team.manage"), async (c) => {
    const p = await withBase(await body(c, staffBody));
    const bid = c.get("business").id;
    const seats = planFor(deps, c.get("business")).staff;
    if (seats !== null) {
      const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(staff).where(and(eq(staff.businessId, bid), eq(staff.active, true)));
      if ((n?.n ?? 0) >= seats) throw new HttpError(402, `Your plan includes ${seats} team members. Upgrade to ${PLANS[tierForStaff((n?.n ?? 0) + 1)].name} in Settings → Plan to add more.`, "upgrade_required");
    }
    const row = await db.transaction(async (tx) => {
      const [s] = await tx.insert(staff).values({ ...p, businessId: bid }).returning();
      if (p.hours?.length) await tx.insert(staffHours).values(p.hours.map((h) => ({ staffId: s!.id, weekday: h.weekday, startMin: h.start, endMin: h.end })));
      return s!;
    });
    return c.json({ staff: row }, 201);
  });

  const ownStaff = async (bid: string, id: string) => one(db.select().from(staff).where(and(eq(staff.id, id), eq(staff.businessId, bid))), "Team member");

  r.patch("/:businessId/staff/:staffId", can("team.manage"), async (c) => {
    const p = await withBase(await body(c, staffBody.partial()));
    const s = await ownStaff(c.get("business").id, c.req.param("staffId"));
    const { hours, ...rest } = p;
    const row = await db.transaction(async (tx) => {
      const [u] = Object.keys(rest).length ? await tx.update(staff).set(rest).where(eq(staff.id, s.id)).returning() : [s];
      if (hours) {
        await tx.delete(staffHours).where(eq(staffHours.staffId, s.id));
        if (hours.length) await tx.insert(staffHours).values(hours.map((h) => ({ staffId: s.id, weekday: h.weekday, startMin: h.start, endMin: h.end })));
      }
      return u!;
    });
    return c.json({ staff: row });
  });

  r.post("/:businessId/staff/:staffId/time-off", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }), reason: z.string().max(200).optional() }));
    const s = await ownStaff(c.get("business").id, c.req.param("staffId"));
    if (Date.parse(p.end) <= Date.parse(p.start)) throw new HttpError(400, "Time off must end after it starts.", "bad_range");
    const [row] = await db.insert(staffTimeOff).values({ staffId: s.id, startsAt: new Date(p.start), endsAt: new Date(p.end), reason: p.reason ?? "" }).returning();
    return c.json({ timeOff: row }, 201);
  });

  r.get("/:businessId/staff/:staffId/time-off", can("calendar.view"), async (c) => {
    const s = await ownStaff(c.get("business").id, c.req.param("staffId"));
    return c.json({ timeOff: await db.select().from(staffTimeOff).where(eq(staffTimeOff.staffId, s.id)).orderBy(asc(staffTimeOff.startsAt)) });
  });

  r.delete("/:businessId/staff/:staffId/time-off/:id", can("calendar.manage"), async (c) => {
    const s = await ownStaff(c.get("business").id, c.req.param("staffId"));
    await db.delete(staffTimeOff).where(and(eq(staffTimeOff.id, c.req.param("id")), eq(staffTimeOff.staffId, s.id)));
    return c.body(null, 204);
  });

  r.post("/:businessId/invites", can("team.manage"), async (c) => {
    const p = await body(c, z.object({ email: z.string().email(), role: z.enum(["manager", "front_desk", "staff"]), staffId: uuid.nullable().optional() }));
    const b = c.get("business");
    if (p.staffId) await ownStaff(b.id, p.staffId);
    const [row] = await db.insert(invites).values({ businessId: b.id, email: p.email.toLowerCase(), role: p.role, staffId: p.staffId ?? null }).returning();
    await deps.notify.email(p.email, `Join ${b.name}`, `You've been invited to ${b.name}. Sign in with ${p.email} to accept.`);
    return c.json({ invite: row }, 201);
  });

  r.patch("/:businessId/members/:memberId", can("team.manage"), async (c) => {
    const p = await body(c, z.object({ role: z.enum(["owner", "manager", "front_desk", "staff"]).optional(), staffId: uuid.nullable().optional() }));
    const b = c.get("business");
    const m = await one(db.select().from(memberships).where(and(eq(memberships.id, c.req.param("memberId")), eq(memberships.businessId, b.id))), "Member");
    if ((p.role === "owner" || m.role === "owner") && c.get("membership").role !== "owner") throw new HttpError(403, "Only an owner can change owners.", "forbidden");
    if (m.role === "owner" && p.role && p.role !== "owner") {
      const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(memberships).where(and(eq(memberships.businessId, b.id), eq(memberships.role, "owner")));
      if (n <= 1) throw new HttpError(409, "A business needs at least one owner.", "last_owner");
    }
    const [row] = await db.update(memberships).set(p).where(eq(memberships.id, m.id)).returning();
    return c.json({ member: row });
  });

  /* ---------------------------------- locations ---------------------------------- */

  r.get("/:businessId/locations", can("calendar.view"), async (c) =>
    c.json({ locations: await db.select().from(locations).where(eq(locations.businessId, c.get("business").id)).orderBy(asc(locations.createdAt)) }),
  );
  const locationBody = z.object({ name: z.string().min(1).max(80), address: z.string().max(200).nullable().optional(), lat: z.number().nullable().optional(), lng: z.number().nullable().optional(), isMobileBase: z.boolean().optional(), active: z.boolean().optional() });
  r.post("/:businessId/locations", can("business.manage"), async (c) => {
    const p = await body(c, locationBody);
    const max = planFor(deps, c.get("business")).locations;
    const [have] = await db.select({ n: sql<number>`count(*)::int` }).from(locations).where(eq(locations.businessId, c.get("business").id));
    if (max !== null && (have?.n ?? 0) >= max) throw new HttpError(402, `Your plan includes ${max} location${max === 1 ? "" : "s"}. Upgrade to ${PLANS[tierForLocations((have?.n ?? 0) + 1)].name} in Settings → Plan for more.`, "upgrade_required");
    const [row] = await db.insert(locations).values({ ...p, businessId: c.get("business").id }).returning();
    return c.json({ location: row }, 201);
  });
  r.patch("/:businessId/locations/:id", can("business.manage"), async (c) => {
    const p = await body(c, locationBody.partial());
    const row = await one(db.update(locations).set(p).where(and(eq(locations.id, c.req.param("id")), eq(locations.businessId, c.get("business").id))).returning(), "Location");
    return c.json({ location: row });
  });

  /* ---------------------------------- services ---------------------------------- */

  r.get("/:businessId/services", can("calendar.view"), async (c) => {
    const bid = c.get("business").id;
    const [rows, links] = await Promise.all([
      db.select().from(services).where(eq(services.businessId, bid)).orderBy(asc(services.careType), asc(services.sort), asc(services.name)),
      db.select().from(serviceStaff).innerJoin(services, eq(services.id, serviceStaff.serviceId)).where(eq(services.businessId, bid)),
    ]);
    return c.json({ services: rows.map((s) => ({ ...s, staffIds: links.filter((l) => l.service_staff.serviceId === s.id).map((l) => l.service_staff.staffId) })) });
  });

  const serviceBody = z.object({
    careType,
    name: z.string().min(1).max(80),
    description: z.string().max(1000).optional(),
    category: z.string().max(60).optional(),
    duration: sizeMap.optional(),
    price: sizeMap,
    bufferMin: z.number().int().min(0).max(240).optional(),
    isAddon: z.boolean().optional(),
    /** Rentals: how many you own, and a photo for the catalog. */
    stock: z.number().int().min(0).max(10_000).optional(),
    photoUrl: z.string().url().max(500).nullable().optional(),
    /** Event items: supplies one uses, for the shopping list. */
    materials: z.array(z.object({ item: z.string().min(1).max(80), quantity: z.number().min(0).max(100_000) })).max(30).optional(),
    /** Bakery menu and costing. */
    options: z.array(z.object({ key: z.string().min(1).max(30), name: z.string().min(1).max(40), required: z.boolean(), multi: z.boolean(), choices: z.array(z.object({ key: z.string().min(1).max(30), label: z.string().min(1).max(60), price: z.number().int().min(-1_000_000).max(1_000_000), servings: z.number().int().positive().nullable().optional() })).min(1).max(20) })).max(10).optional(),
    rules: z.array(z.object({ if: z.object({ group: z.string(), choice: z.string() }), block: z.object({ group: z.string(), choice: z.string() }) })).max(50).optional(),
    dailyLimit: z.number().int().min(0).max(10_000).optional(),
    customQuote: z.boolean().optional(),
    subscribable: z.boolean().optional(),
    recipeId: uuid.nullable().optional(),
    recipeQty: z.number().positive().max(100_000).optional(),
    laborMin: z.number().int().min(0).max(10_000).optional(),
    packagingCost: z.number().int().min(0).max(1_000_000).optional(),
    netWeight: z.string().max(40).nullable().optional(),
    bookableOnline: z.boolean().optional(),
    active: z.boolean().optional(),
    sort: z.number().int().optional(),
    /** Scoop services: how often the visit repeats. */
    frequency: z.enum(["once", "weekly", "biweekly", "twice_weekly", "every_4_weeks", "monthly"]).nullable().optional(),
    /** Empty = every groomer can do it. */
    staffIds: z.array(uuid).optional(),
  });
  const zeroSizes = { small: 0, medium: 0, large: 0, giant: 0 };

  async function setServiceStaff(tx: typeof db, bid: string, serviceId: string, staffIds: string[] | undefined) {
    if (!staffIds) return;
    if (staffIds.length) {
      const owned = await tx.select({ id: staff.id }).from(staff).where(and(eq(staff.businessId, bid), inArray(staff.id, staffIds)));
      if (owned.length !== new Set(staffIds).size) throw new HttpError(400, "Unknown team member in staffIds.", "bad_staff");
    }
    await tx.delete(serviceStaff).where(eq(serviceStaff.serviceId, serviceId));
    if (staffIds.length) await tx.insert(serviceStaff).values(staffIds.map((staffId) => ({ serviceId, staffId })));
  }

  r.post("/:businessId/services", can("catalog.manage"), async (c) => {
    const { staffIds, ...p } = await body(c, serviceBody);
    if (p.careType === "grooming" && (!p.duration || Object.values(p.duration).some((d) => d < 5))) throw new HttpError(400, "Grooming services need a duration for every size.", "no_duration");
    if (p.careType === "scoop" && !p.frequency && !p.isAddon) throw new HttpError(400, "Yard services need a frequency (once, weekly, …).", "no_frequency");
    const bid = c.get("business").id;
    const row = await db.transaction(async (tx) => {
      const [s] = await tx.insert(services).values({ ...p, duration: p.duration ?? zeroSizes, businessId: bid }).returning();
      await setServiceStaff(tx as unknown as typeof db, bid, s!.id, staffIds);
      return s!;
    });
    return c.json({ service: { ...row, staffIds: staffIds ?? [] } }, 201);
  });

  r.patch("/:businessId/services/:id", can("catalog.manage"), async (c) => {
    const { staffIds, ...p } = await body(c, serviceBody.partial());
    const bid = c.get("business").id;
    const svc = await one(db.select().from(services).where(and(eq(services.id, c.req.param("id")), eq(services.businessId, bid))), "Service");
    const row = await db.transaction(async (tx) => {
      const [s] = Object.keys(p).length ? await tx.update(services).set(p).where(eq(services.id, svc.id)).returning() : [svc];
      await setServiceStaff(tx as unknown as typeof db, bid, svc.id, staffIds);
      return s!;
    });
    return c.json({ service: row });
  });

  /* -------------------------------- lodging units -------------------------------- */

  r.get("/:businessId/lodging", can("calendar.view"), async (c) =>
    c.json({ units: await db.select().from(lodgingUnits).where(eq(lodgingUnits.businessId, c.get("business").id)).orderBy(asc(lodgingUnits.sort), asc(lodgingUnits.name)) }),
  );
  const unitBody = z.object({ name: z.string().min(1).max(60), kind: z.enum(["kennel", "run", "suite"]).optional(), maxSize: petSize.optional(), capacity: z.number().int().min(1).max(10).optional(), active: z.boolean().optional(), sort: z.number().int().optional(), locationId: uuid.nullable().optional() });
  r.post("/:businessId/lodging", can("catalog.manage"), async (c) => {
    const p = await body(c, unitBody);
    const [row] = await db.insert(lodgingUnits).values({ ...p, businessId: c.get("business").id }).returning();
    return c.json({ unit: row }, 201);
  });
  r.patch("/:businessId/lodging/:id", can("catalog.manage"), async (c) => {
    const p = await body(c, unitBody.partial());
    const row = await one(db.update(lodgingUnits).set(p).where(and(eq(lodgingUnits.id, c.req.param("id")), eq(lodgingUnits.businessId, c.get("business").id))).returning(), "Unit");
    return c.json({ unit: row });
  });

  /* ------------------------------- clients & pets ------------------------------- */

  r.get("/:businessId/clients", can("clients.view"), async (c) => {
    const q = query(c, z.object({ q: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }));
    const bid = c.get("business").id;
    const like = q.q ? `%${q.q.replace(/[%_]/g, "")}%` : null;
    const rows = await db
      .select()
      .from(clients)
      .where(and(eq(clients.businessId, bid), like ? or(ilike(clients.firstName, like), ilike(clients.lastName, like), ilike(clients.email, like), ilike(clients.phone, like)) : undefined))
      .orderBy(asc(clients.firstName), asc(clients.lastName))
      .limit(q.limit)
      .offset(q.offset);
    const petRows = rows.length ? await db.select().from(pets).where(inArray(pets.clientId, rows.map((r) => r.id))) : [];
    return c.json({ clients: rows.map((cl) => ({ ...cl, pets: petRows.filter((p) => p.clientId === cl.id) })) });
  });

  const clientBody = z.object({
    firstName: z.string().min(1).max(60),
    lastName: z.string().max(60).optional(),
    email: z.string().email().nullable().optional(),
    phone: z.string().max(30).nullable().optional(),
    address: z.string().max(200).nullable().optional(),
    lat: z.number().nullable().optional(),
    lng: z.number().nullable().optional(),
    zip: z.string().max(12).nullable().optional(),
    gateCode: z.string().max(60).nullable().optional(),
    accessNotes: z.string().max(2000).optional(),
    notes: z.string().max(5000).optional(),
    tags: z.array(z.string().max(30)).max(20).optional(),
    marketingOptIn: z.boolean().optional(),
  });
  r.post("/:businessId/clients", can("clients.manage"), async (c) => {
    const p = await body(c, clientBody);
    if (p.address && p.lat == null) Object.assign(p, await locate(deps, p));
    const [row] = await db.insert(clients).values({ ...p, email: p.email?.toLowerCase() ?? null, businessId: c.get("business").id, source: "staff" }).returning();
    return c.json({ client: row }, 201);
  });

  const ownClient = (bid: string, id: string) => one(db.select().from(clients).where(and(eq(clients.id, id), eq(clients.businessId, bid))), "Client");

  r.get("/:businessId/clients/:id", can("clients.view"), async (c) => {
    const b = c.get("business");
    const cl = await ownClient(b.id, c.req.param("id"));
    const [petRows, history] = await Promise.all([
      db.select().from(pets).where(eq(pets.clientId, cl.id)),
      db.select().from(appointments).where(eq(appointments.clientId, cl.id)).orderBy(desc(appointments.createdAt)).limit(50),
    ]);
    return c.json({ client: cl, pets: petRows, appointments: await serializeAppointments(deps, history) });
  });

  r.patch("/:businessId/clients/:id", can("clients.manage"), async (c) => {
    const p = await body(c, clientBody.partial());
    const cl = await ownClient(c.get("business").id, c.req.param("id"));
    if (p.address !== undefined && p.address !== cl.address && p.lat === undefined) Object.assign(p, p.address ? await locate(deps, p) : { lat: null, lng: null });
    const [row] = await db.update(clients).set({ ...p, email: p.email === undefined ? undefined : (p.email?.toLowerCase() ?? null) }).where(eq(clients.id, cl.id)).returning();
    return c.json({ client: row });
  });

  const petBody = z.object({
    name: z.string().min(1).max(60),
    species: z.enum(["dog", "cat", "other"]).optional(),
    breed: z.string().max(80).optional(),
    weightLb: z.number().positive().max(300).nullable().optional(),
    size: petSize.optional(),
    sex: z.enum(["male", "female"]).nullable().optional(),
    birthdate: isoDate.nullable().optional(),
    coat: z.string().max(40).nullable().optional(),
    temperament: z.record(z.string(), z.string().max(60)).optional(),
    behaviorFlags: z.array(z.string().max(40)).max(20).optional(),
    medicalNotes: z.string().max(5000).optional(),
    groomingNotes: z.string().max(5000).optional(),
    vaccines: z.array(z.object({ name: z.string().max(60), expiresOn: isoDate, documentUrl: z.string().url().optional() })).max(30).optional(),
    photoUrl: z.string().url().nullable().optional(),
    active: z.boolean().optional(),
  });
  r.post("/:businessId/clients/:id/pets", can("clients.manage"), async (c) => {
    const p = await body(c, petBody);
    const cl = await ownClient(c.get("business").id, c.req.param("id"));
    const size = p.size ?? (p.weightLb ? sizeForWeight(p.weightLb) : "medium");
    const [row] = await db.insert(pets).values({ ...p, size, businessId: cl.businessId, clientId: cl.id }).returning();
    return c.json({ pet: row }, 201);
  });
  r.patch("/:businessId/pets/:petId", can("clients.manage"), async (c) => {
    const p = await body(c, petBody.partial());
    const bid = c.get("business").id;
    const pet = await one(db.select().from(pets).where(and(eq(pets.id, c.req.param("petId")), eq(pets.businessId, bid))), "Pet");
    const size = p.size ?? (p.weightLb ? sizeForWeight(p.weightLb) : undefined);
    const [row] = await db.update(pets).set({ ...p, size }).where(eq(pets.id, pet.id)).returning();
    return c.json({ pet: row });
  });

  /* ------------------------------ calendar & booking ------------------------------ */

  r.get("/:businessId/calendar", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ date: isoDate, days: z.coerce.number().int().min(1).max(31).default(1) }));
    const b = c.get("business");
    const m = c.get("membership");
    const from = zonedToUtc(q.date, 0, b.timezone);
    const to = zonedToUtc(addDaysIso(q.date, q.days), 0, b.timezone);
    const lastDay = addDaysIso(q.date, q.days);
    await ensurePlanVisits(deps, b, lastDay);
    const rows = await db
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.businessId, b.id),
          or(
            and(eq(appointments.careType, "grooming"), lt(appointments.startsAt, to), gte(appointments.heldUntil, from)),
            and(eq(appointments.careType, "boarding"), lt(appointments.checkIn, lastDay), sql`${appointments.checkOut} >= ${q.date}`),
            and(inArray(appointments.careType, ["daycare", "scoop"]), gte(appointments.checkIn, q.date), lt(appointments.checkIn, lastDay)),
            // Rentals show on every day they're out.
            and(eq(appointments.careType, "rental"), lt(appointments.checkIn, lastDay), sql`${appointments.checkOut} >= ${q.date}`),
            and(eq(appointments.careType, "event"), gte(appointments.checkIn, q.date), lt(appointments.checkIn, lastDay)),
          ),
          // Groomers with the "staff" role see their own grooming visits plus the facility's boarding/daycare (and the rental run).
          m.role === "staff" ? or(eq(appointments.staffId, m.staffId ?? sql`null`), inArray(appointments.careType, ["boarding", "daycare", "rental", "event"])) : undefined,
        ),
      )
      .orderBy(asc(appointments.startsAt));
    const [people, units] = await Promise.all([
      db.select().from(staff).where(and(eq(staff.businessId, b.id), eq(staff.active, true))).orderBy(asc(staff.createdAt)),
      db.select().from(lodgingUnits).where(and(eq(lodgingUnits.businessId, b.id), eq(lodgingUnits.active, true))).orderBy(asc(lodgingUnits.sort)),
    ]);
    return c.json({ date: q.date, days: q.days, timezone: b.timezone, staff: people, units, appointments: await serializeAppointments(deps, rows) });
  });

  r.get("/:businessId/availability", can("calendar.view"), async (c) => {
    const q = query(
      c,
      z.object({
        careType: careType.default("grooming"),
        date: isoDate.optional(),
        checkIn: isoDate.optional(),
        checkOut: isoDate.optional(),
        serviceIds: csv(uuid),
        sizes: csv(petSize),
        staffId: uuid.optional(),
        excludeAppointmentId: uuid.optional(),
        /** Mobile: the client being booked, so slots account for driving to their address. */
        clientId: uuid.optional(),
      }),
    );
    const b = c.get("business");
    if (q.careType === "grooming") {
      if (!q.date) throw new HttpError(400, "date is required", "validation");
      const res = await groomingSlots(deps, b, { date: q.date, serviceIds: q.serviceIds, sizes: q.sizes, staffId: q.staffId, publicOnly: false, excludeAppointmentId: q.excludeAppointmentId });
      if (q.clientId && b.kind !== "salon" && b.kind !== "facility") {
        const cl = await ownClient(b.id, q.clientId);
        if (cl.lat != null && cl.lng != null) return c.json({ ...res, travelAware: true, slots: await filterSlotsByTravel(deps, b, q.date, res.slots, { lat: cl.lat, lng: cl.lng }, q.excludeAppointmentId) });
      }
      return c.json({ ...res, travelAware: false });
    }
    if (q.careType === "boarding") {
      if (!q.checkIn || !q.checkOut) throw new HttpError(400, "checkIn and checkOut are required", "validation");
      return c.json({ units: await boardingUnits(deps, b, { checkIn: q.checkIn, checkOut: q.checkOut, sizes: q.sizes, excludeAppointmentId: q.excludeAppointmentId }) });
    }
    return c.json({ days: await daycareDays(deps, b, q.date ?? q.checkIn ?? new Date().toISOString().slice(0, 10), 14) });
  });

  const bookingBody = z.object({
    careType: bookableCare,
    clientId: uuid,
    petIds: z.array(uuid).min(1).max(10),
    serviceIds: z.array(uuid).min(1).max(20),
    start: z.string().datetime({ offset: true }).optional(),
    staffId: uuid.nullable().optional(),
    checkIn: isoDate.optional(),
    checkOut: isoDate.optional(),
    unitId: uuid.nullable().optional(),
    notes: z.string().max(2000).optional(),
  });
  r.post("/:businessId/appointments", can("calendar.manage"), async (c) => {
    const p = await body(c, bookingBody);
    const res = await createBooking(deps, c.get("business"), { ...p, source: "staff", createdByUserId: c.get("user").id });
    return c.json(res, 201);
  });

  const ownAppt = async (c: { get: (k: "business" | "membership") => unknown }, id: string) => {
    const b = c.get("business") as Env["Variables"]["business"];
    const m = c.get("membership") as Env["Variables"]["membership"];
    const a = await one(db.select().from(appointments).where(and(eq(appointments.id, id), eq(appointments.businessId, b.id))), "Appointment");
    if (m.role === "staff" && (a.careType === "grooming" || a.careType === "scoop") && a.staffId !== m.staffId) throw notFound("Appointment");
    return a as Appointment;
  };

  r.get("/:businessId/appointments/:id", can("calendar.view"), async (c) => {
    const a = await ownAppt(c, c.req.param("id"));
    const [full] = await serializeAppointments(deps, [a]);
    const pays = await db.select().from(payments).where(eq(payments.appointmentId, a.id)).orderBy(asc(payments.createdAt));
    return c.json({ appointment: full, payments: pays });
  });

  r.post("/:businessId/appointments/:id/status", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ status: z.enum(["confirmed", "checked_in", "in_progress", "ready", "completed", "no_show"]) }));
    const a = await ownAppt(c, c.req.param("id"));
    if (p.status === "no_show" && !hasPermission(c.get("membership").role, "calendar.manage")) throw new HttpError(403, "Ask the front desk to mark a no-show.", "forbidden");
    return c.json({ appointment: await setStatus(deps, c.get("business"), a, p.status) });
  });

  r.post("/:businessId/appointments/:id/reschedule", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ start: z.string().datetime({ offset: true }), staffId: uuid.nullable().optional() }));
    const a = await ownAppt(c, c.req.param("id"));
    return c.json({ appointment: await rescheduleGrooming(deps, c.get("business"), a, p.start, p.staffId ?? null, false) });
  });

  r.post("/:businessId/appointments/:id/cancel", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ reason: z.string().max(300).optional() }));
    const a = await ownAppt(c, c.req.param("id"));
    return c.json({ appointment: await cancelBooking(deps, c.get("business"), a, "business", p.reason) });
  });

  r.patch("/:businessId/appointments/:id", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ staffNotes: z.string().max(5000) }));
    const a = await ownAppt(c, c.req.param("id"));
    const [row] = await db.update(appointments).set({ staffNotes: p.staffNotes, updatedAt: new Date() }).where(eq(appointments.id, a.id)).returning();
    return c.json({ appointment: row });
  });

  /* ----------------------------------- reports ----------------------------------- */

  r.get("/:businessId/reports/summary", can("reports.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate }));
    const b = c.get("business");
    const from = zonedToUtc(q.from, 0, b.timezone);
    const to = zonedToUtc(addDaysIso(q.to, 1), 0, b.timezone);
    const inRange = and(eq(appointments.businessId, b.id), gte(appointments.createdAt, from), lt(appointments.createdAt, to));
    const [byStatus, byCare, revenue, topServices, newClients, byStaff] = await Promise.all([
      db.select({ status: appointments.status, n: sql<number>`count(*)::int` }).from(appointments).where(inRange).groupBy(appointments.status),
      db.select({ careType: appointments.careType, n: sql<number>`count(*)::int`, booked: sql<number>`coalesce(sum(${appointments.subtotal}),0)::int` }).from(appointments).where(and(inRange, sql`${appointments.status} not in ('cancelled','no_show')`)).groupBy(appointments.careType),
      db.select({ collected: sql<number>`coalesce(sum(${payments.amount}),0)::int`, fees: sql<number>`coalesce(sum(${payments.platformFee}),0)::int` }).from(payments).where(and(eq(payments.businessId, b.id), gte(payments.createdAt, from), lt(payments.createdAt, to))),
      db
        .select({ name: appointmentItems.name, n: sql<number>`count(*)::int`, amount: sql<number>`sum(${appointmentItems.amount})::int` })
        .from(appointmentItems)
        .innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId))
        .where(and(inRange, sql`${appointments.status} not in ('cancelled','no_show')`))
        .groupBy(appointmentItems.name)
        .orderBy(desc(sql`sum(${appointmentItems.amount})`))
        .limit(10),
      db.select({ n: sql<number>`count(*)::int` }).from(clients).where(and(eq(clients.businessId, b.id), gte(clients.createdAt, from), lt(clients.createdAt, to))),
      db
        .select({ staffId: appointments.staffId, n: sql<number>`count(*)::int`, booked: sql<number>`coalesce(sum(${appointments.subtotal}),0)::int` })
        .from(appointments)
        .where(and(inRange, eq(appointments.careType, "grooming"), sql`${appointments.status} not in ('cancelled','no_show')`))
        .groupBy(appointments.staffId),
    ]);
    return c.json({ from: q.from, to: q.to, byStatus, byCareType: byCare, payments: revenue[0], topServices, newClients: newClients[0]?.n ?? 0, byStaff });
  });

  return r;
}
