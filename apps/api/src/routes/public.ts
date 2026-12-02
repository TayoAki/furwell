import { isIsoDate, sizeForWeight } from "@furwell/core";
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { INDUSTRY_KEYS, type IndustryKey } from "@furwell/core";
import type { Deps, Env } from "../context.ts";
import { appointments, businesses, clients, pets, reviews, services, staff } from "../db/schema.ts";
import { authed } from "../lib/auth.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { boardingUnits, daycareDays, groomingSlots } from "../services/availability.ts";
import { cancelBooking, createBooking, recordPayment, rescheduleGrooming, startOnlinePayment } from "../services/booking.ts";
import { serializeAppointments } from "../services/serialize.ts";
import { coverage, filterSlotsByTravel, loadZones, locate } from "../services/routing.ts";
import { requireAgreements } from "./crm.ts";
import { bookingDrafts, settingsOf } from "../db/schema.ts";
import { weekdayOf, zonedParts } from "@furwell/core";
import { autoDispatchOn, pickGroomer } from "../services/dispatch.ts";

const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const uuid = z.string().uuid();
const careType = z.enum(["grooming", "boarding", "daycare"]);
const petSize = z.enum(["small", "medium", "large", "giant"]);
const csv = <T extends string>(item: z.ZodType<T, string>) =>
  z.string().optional().transform((s) => (s ? s.split(",").filter(Boolean) : [])).pipe(z.array(item));

const PUBLIC_BUSINESS = {
  id: businesses.id,
  slug: businesses.slug,
  name: businesses.name,
  industry: businesses.industry,
  kind: businesses.kind,
  careTypes: businesses.careTypes,
  description: businesses.description,
  phone: businesses.phone,
  address: businesses.address,
  city: businesses.city,
  region: businesses.region,
  lat: businesses.lat,
  lng: businesses.lng,
  timezone: businesses.timezone,
  ratingAvg: businesses.ratingAvg,
  ratingCount: businesses.ratingCount,
  acceptsOnlinePayment: businesses.chargesEnabled,
  settings: businesses.settings,
};

/** Business settings minus the private ones (AI house rules, autonomy, autopilot). */
export function publicSettings(s: unknown) {
  const { aiInstructions: _i, aiAutonomy: _a, autopilot: _p, ...rest } = (s ?? {}) as Record<string, unknown>;
  return rest;
}

/** Great-circle distance in km. */
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

  /** The caller's client record at this business (created on first booking). */
export async function clientForUser(db: Deps["db"], businessId: string, user: Env["Variables"]["user"], source: "marketplace" | "booking_link") {
    const existing = await db.query.clients.findFirst({ where: and(eq(clients.businessId, businessId), eq(clients.userId, user.id)) });
    if (existing) return existing;
    // Link a profile the business already created for this email.
    const byEmail = await db.query.clients.findFirst({ where: and(eq(clients.businessId, businessId), eq(clients.email, user.email)) });
    if (byEmail && !byEmail.userId) {
      const [linked] = await db.update(clients).set({ userId: user.id }).where(eq(clients.id, byEmail.id)).returning();
      return linked!;
    }
    const [first, ...rest] = (user.name || user.email.split("@")[0]!).split(" ");
    const [row] = await db.insert(clients).values({ businessId, userId: user.id, firstName: first ?? "Client", lastName: rest.join(" "), email: user.email, phone: user.phone, source }).returning();
    return row!;
  }


export function publicRoutes(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;

  const bySlug = async (slug: string) => {
    const [b] = await db.select().from(businesses).where(eq(businesses.slug, slug)).limit(1);
    if (!b) throw notFound("Business");
    return b;
  };

  /** Marketplace search: listed businesses near a point, by care type and text. */
  r.get("/businesses", async (c) => {
    const q = query(c, z.object({
      q: z.string().max(80).optional(),
      careType: careType.optional(),
      lat: z.coerce.number().min(-90).max(90).optional(),
      lng: z.coerce.number().min(-180).max(180).optional(),
      radiusKm: z.coerce.number().min(1).max(200).default(40),
      industry: z.enum(INDUSTRY_KEYS as [IndustryKey, ...IndustryKey[]]).default("pets"),
      limit: z.coerce.number().int().min(1).max(50).default(20),
    }));
    const box = q.lat !== undefined && q.lng !== undefined ? { dLat: q.radiusKm / 111, dLng: q.radiusKm / (111 * Math.max(0.1, Math.cos((q.lat * Math.PI) / 180))) } : null;
    const like = q.q ? `%${q.q.replace(/[%_]/g, "")}%` : null;
    const rows = await db
      .select(PUBLIC_BUSINESS)
      .from(businesses)
      .where(and(
        eq(businesses.listed, true),
        // The marketplace is per trade (pets by default), so a pet owner never sees a lawn company.
        eq(businesses.industry, q.industry),
        q.careType ? sql`${q.careType}::care_type = any(${businesses.careTypes})` : undefined,
        like ? or(ilike(businesses.name, like), ilike(businesses.city, like), ilike(businesses.description, like)) : undefined,
        box ? and(gte(businesses.lat, q.lat! - box.dLat), lte(businesses.lat, q.lat! + box.dLat), gte(businesses.lng, q.lng! - box.dLng), lte(businesses.lng, q.lng! + box.dLng)) : undefined,
      ))
      .limit(200);
    const withDistance = rows.map((b) => ({ ...b, settings: publicSettings(b.settings), distanceKm: box && b.lat !== null && b.lng !== null ? Math.round(km({ lat: q.lat!, lng: q.lng! }, { lat: b.lat, lng: b.lng }) * 10) / 10 : null }));
    const filtered = box ? withDistance.filter((b) => b.distanceKm !== null && b.distanceKm <= q.radiusKm) : withDistance;
    filtered.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0) || (b.ratingAvg ?? 0) - (a.ratingAvg ?? 0));
    return c.json({ businesses: filtered.slice(0, q.limit) });
  });

  /** A business's booking page. Works whether or not it's listed in the marketplace. */
  r.get("/businesses/:slug", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const [svc, team, recent] = await Promise.all([
      db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.active, true), eq(services.bookableOnline, true))).orderBy(asc(services.careType), asc(services.sort), asc(services.name)),
      db.select({ id: staff.id, name: staff.name, title: staff.title, bio: staff.bio, color: staff.color }).from(staff).where(and(eq(staff.businessId, b.id), eq(staff.active, true), eq(staff.bookableOnline, true))),
      db.select({ rating: reviews.rating, body: reviews.body, reply: reviews.reply, createdAt: reviews.createdAt }).from(reviews).where(eq(reviews.businessId, b.id)).orderBy(desc(reviews.createdAt)).limit(10),
    ]);
    const pick = Object.fromEntries(Object.keys(PUBLIC_BUSINESS).map((k) => [k, k === "settings" ? publicSettings(b.settings) : (b as Record<string, unknown>)[k === "acceptsOnlinePayment" ? "chargesEnabled" : k]]));
    const zones = await loadZones(deps, b.id);
    // Opening hours = earliest start / latest end across bookable staff, per weekday.
    const hrs = await db.execute<{ weekday: number; open: number; close: number }>(sql`select h.weekday, min(h.start_min)::int open, max(h.end_min)::int close from staff_hours h join staff s on s.id = h.staff_id where s.business_id = ${b.id} and s.active and s.bookable_online group by h.weekday order by h.weekday`);
    const st = settingsOf(b);
    return c.json({ hours: hrs.rows, policy: { cancelWindowHours: st.cancelWindowHours, cancelFeePct: st.cancelFeePct, depositPct: st.depositPct }, assistant: !!deps.ai && st.aiReceptionist, business: pick, services: svc, staff: team, reviews: recent, serviceArea: { drawn: zones.length > 0, zones: zones.map((z) => ({ name: z.name, weekdays: z.weekdays, zips: z.zips })) } });
  });

  r.get("/businesses/:slug/availability", async (c) => {
    const q = query(c, z.object({ careType: careType.default("grooming"), date: isoDate.optional(), checkIn: isoDate.optional(), checkOut: isoDate.optional(), serviceIds: csv(uuid), sizes: csv(petSize), staffId: uuid.optional(), address: z.string().max(200).optional(), zip: z.string().max(12).optional(), lat: z.coerce.number().optional(), lng: z.coerce.number().optional() }));
    const b = await bySlug(c.req.param("slug"));
    if (q.careType === "grooming") {
      if (!q.date) throw new HttpError(400, "date is required", "validation");
      let res: { durationMin: number; subtotal: number; bufferMin?: number; slots: (import("@furwell/core").Slot & { efficient?: boolean })[] } = await groomingSlots(deps, b, { date: q.date, serviceIds: q.serviceIds, sizes: q.sizes, staffId: q.staffId, publicOnly: true });
      // Mobile groomers: only days they cover this address, and only times the van can drive to.
      // Hybrids (salon + van) only get van rules when the customer gives an address.
      if (b.kind === "mobile" || (b.kind === "hybrid" && (q.address || q.zip || q.lat != null))) {
        const where = await locate(deps, { address: q.address, zip: q.zip, lat: q.lat, lng: q.lng });
        const point = where.lat != null && where.lng != null ? { lat: where.lat, lng: where.lng } : null;
        const cov = await coverage(deps, b.id, { zip: where.zip, point });
        if (!cov.served) return c.json({ ...res, slots: [], reason: "outside_area", serviceDays: [] });
        if (!cov.weekdays.includes(weekdayOf(q.date))) return c.json({ ...res, slots: [], reason: "not_service_day", serviceDays: cov.weekdays });
        if (point) res = { ...res, slots: await filterSlotsByTravel(deps, b, q.date, res.slots, point) };
        return c.json({ ...res, serviceDays: cov.weekdays, slots: res.slots.map((s) => ({ start: s.start, end: s.end, minutes: s.minutes, staffId: q.staffId ?? s.suggestedStaffId, efficient: s.efficient ?? false })) });
      }
      // Don't reveal who else is free; just the start times and a suggested groomer.
      return c.json({ ...res, slots: res.slots.map(({ start, end, minutes, suggestedStaffId }) => ({ start, end, minutes, staffId: q.staffId ?? suggestedStaffId })) });
    }
    if (q.careType === "boarding") {
      if (!q.checkIn || !q.checkOut) throw new HttpError(400, "checkIn and checkOut are required", "validation");
      const free = await boardingUnits(deps, b, { checkIn: q.checkIn, checkOut: q.checkOut, sizes: q.sizes });
      return c.json({ available: free.length > 0, units: free.map((u) => ({ id: u.id, name: u.name, kind: u.kind })) });
    }
    return c.json({ days: await daycareDays(deps, b, q.date ?? q.checkIn ?? new Date().toISOString().slice(0, 10), 14) });
  });

  /* ------------------------------ signed-in customers ------------------------------ */

  const me = new Hono<Env>();
  me.use("*", authed(deps));

  const clientFor = (businessId: string, user: Env["Variables"]["user"], source: "marketplace" | "booking_link") => clientForUser(db, businessId, user, source);

  me.get("/businesses/:slug/profile", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const cl = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.userId, c.get("user").id)) });
    return c.json({ client: cl ?? null, pets: cl ? await db.select().from(pets).where(and(eq(pets.clientId, cl.id), eq(pets.active, true))) : [] });
  });

  // Pets give a weight; other trades (a car, say) give a size tier and their own kind of "species".
  const newPet = z.object({ name: z.string().min(1).max(60), breed: z.string().max(80).optional(), weightLb: z.number().positive().max(300).optional(), size: z.enum(["small", "medium", "large", "giant"]).optional(), species: z.string().min(1).max(20).optional(), coat: z.string().max(40).optional(), groomingNotes: z.string().max(2000).optional() });

  me.post("/businesses/:slug/bookings", async (c) => {
    const p = await body(c, z.object({
      via: z.enum(["marketplace", "booking_link"]).default("booking_link"),
      careType,
      petIds: z.array(uuid).max(10).default([]),
      newPets: z.array(newPet).max(10).default([]),
      serviceIds: z.array(uuid).min(1).max(20),
      start: z.string().datetime({ offset: true }).optional(),
      staffId: uuid.nullable().optional(),
      checkIn: isoDate.optional(),
      checkOut: isoDate.optional(),
      notes: z.string().max(2000).optional(),
      payOnline: z.boolean().default(false),
      promoCode: z.string().max(40).optional(),
      /** Mobile grooming: where the van goes. */
      address: z.string().max(200).optional(),
      zip: z.string().max(12).optional(),
      gateCode: z.string().max(60).optional(),
      accessNotes: z.string().max(2000).optional(),
    }));
    if (!p.petIds.length && !p.newPets.length) throw new HttpError(400, "Choose at least one pet.", "no_pets");
    const b = await bySlug(c.req.param("slug"));
    let client = await clientFor(b.id, c.get("user"), p.via);
    if (b.kind === "mobile" || b.kind === "hybrid") {
      if (b.kind === "mobile" && p.careType === "grooming" && !p.address && !client.address) throw new HttpError(400, "Add the address where we'll park the van.", "no_address");
      if (p.address) {
        const where = await locate(deps, { address: p.address, zip: p.zip });
        [client] = await db.update(clients).set({ address: p.address, zip: where.zip, lat: where.lat, lng: where.lng, ...(p.gateCode ? { gateCode: p.gateCode } : {}), ...(p.accessNotes ? { accessNotes: p.accessNotes } : {}) }).where(eq(clients.id, client.id)).returning() as [typeof client];
      }
      const cov = await coverage(deps, b.id, { zip: client.zip, point: client.lat != null && client.lng != null ? { lat: client.lat, lng: client.lng } : null });
      if ((b.kind === "mobile" || p.address) && !cov.served) throw new HttpError(400, `${b.name} doesn't come out to that address yet.`, "outside_area");
    }
    await requireAgreements(deps, b.id, client.id, p.careType);
    const created = p.newPets.length
      ? await db.insert(pets).values(p.newPets.map((n) => ({ ...n, businessId: b.id, clientId: client.id, size: n.size ?? (n.weightLb ? sizeForWeight(n.weightLb) : "medium") }))).returning({ id: pets.id })
      : [];
    // Auto-dispatch: "any groomer" bookings go to the best fit for that time, with the reason recorded.
    let dispatched: { staffId: string; reason: string } | null = null;
    if (p.careType === "grooming" && !p.staffId && p.start && autoDispatchOn(b)) {
      const date = zonedParts(new Date(p.start), b.timezone).date;
      const sizes = (await db.select({ size: pets.size }).from(pets).where(inArray(pets.id, [...p.petIds, ...created.map((x) => x.id)]))).map((x) => x.size);
      const slot = (await groomingSlots(deps, b, { date, serviceIds: p.serviceIds, sizes, publicOnly: true })).slots.find((s) => s.start === new Date(p.start!).toISOString());
      if (slot) dispatched = await pickGroomer(deps, b, { date, slot, clientId: client.id });
    }
    const res = await createBooking(deps, b, {
      careType: p.careType,
      clientId: client.id,
      promoCode: p.promoCode || undefined,
      petIds: [...p.petIds, ...created.map((x) => x.id)],
      serviceIds: p.serviceIds,
      start: p.start,
      staffId: dispatched?.staffId ?? p.staffId,
      checkIn: p.checkIn,
      checkOut: p.checkOut,
      notes: p.notes,
      source: p.via,
      createdByUserId: c.get("user").id,
      payOnline: p.payOnline,
    });
    if (dispatched) await db.update(appointments).set({ assignReason: `Auto-assigned: ${dispatched.reason}` }).where(eq(appointments.id, res.appointment.id));
    await db.update(bookingDrafts).set({ bookedAt: new Date() }).where(and(eq(bookingDrafts.businessId, b.id), eq(bookingDrafts.userId, c.get("user").id)));
    await deps.notify.email(c.get("user").email, `Booked at ${b.name}`, `Your booking ${res.appointment.ref} is ${res.appointment.status}.`);
    return c.json(res, 201);
  });

  /** All of the caller's bookings across every business. */
  me.get("/bookings", async (c) => {
    const mine = await db.select({ id: clients.id }).from(clients).where(eq(clients.userId, c.get("user").id));
    if (!mine.length) return c.json({ bookings: [] });
    const rows = await db.select().from(appointments).where(inArray(appointments.clientId, mine.map((m) => m.id))).orderBy(desc(appointments.startsAt), desc(appointments.checkIn)).limit(200);
    const biz = rows.length ? await db.select({ id: businesses.id, name: businesses.name, slug: businesses.slug, timezone: businesses.timezone, address: businesses.address, phone: businesses.phone }).from(businesses).where(inArray(businesses.id, [...new Set(rows.map((r) => r.businessId))])) : [];
    const full = await serializeAppointments(deps, rows);
    return c.json({ bookings: full.map((a) => ({ ...a, staffNotes: undefined, business: biz.find((b) => b.id === a.businessId) })) });
  });

  async function myBooking(userId: string, id: string) {
    const [row] = await db
      .select({ a: appointments, b: businesses })
      .from(appointments)
      .innerJoin(clients, eq(clients.id, appointments.clientId))
      .innerJoin(businesses, eq(businesses.id, appointments.businessId))
      .where(and(eq(appointments.id, id), eq(clients.userId, userId)))
      .limit(1);
    if (!row) throw notFound("Booking");
    return row;
  }

  me.post("/bookings/:id/cancel", async (c) => {
    const { a, b } = await myBooking(c.get("user").id, c.req.param("id"));
    const p = await body(c, z.object({ reason: z.string().max(300).optional() }));
    return c.json({ appointment: await cancelBooking(deps, b, a, "customer", p.reason) });
  });

  me.post("/bookings/:id/reschedule", async (c) => {
    const { a, b } = await myBooking(c.get("user").id, c.req.param("id"));
    const p = await body(c, z.object({ start: z.string().datetime({ offset: true }) }));
    return c.json({ appointment: await rescheduleGrooming(deps, b, a, p.start, a.staffId, true) });
  });

  me.post("/bookings/:id/pay", async (c) => {
    const { a, b } = await myBooking(c.get("user").id, c.req.param("id"));
    return c.json({ payment: await startOnlinePayment(deps, b, a) });
  });

  /** After PaymentSheet succeeds; the webhook does the same thing as a backstop. */
  me.post("/bookings/:id/payment-confirmed", async (c) => {
    const { a } = await myBooking(c.get("user").id, c.req.param("id"));
    return c.json({ appointment: await recordPayment(deps, a.id) });
  });

  me.post("/bookings/:id/review", async (c) => {
    const { a, b } = await myBooking(c.get("user").id, c.req.param("id"));
    if (a.status !== "completed") throw new HttpError(409, "You can review a visit after it's completed.", "not_completed");
    const p = await body(c, z.object({ rating: z.number().int().min(1).max(5), body: z.string().max(2000).optional() }));
    await db.transaction(async (tx) => {
      await tx.insert(reviews).values({ businessId: b.id, appointmentId: a.id, userId: c.get("user").id, rating: p.rating, body: p.body ?? "" });
      await tx.execute(sql`update businesses set rating_count = s.n, rating_avg = s.avg from (select count(*)::int n, avg(rating)::real avg from reviews where business_id = ${b.id}) s where businesses.id = ${b.id}`);
    });
    return c.json({ ok: true }, 201);
  });

  r.route("/me", me);
  return r;
}
