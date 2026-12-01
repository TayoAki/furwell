import { addDaysIso, zonedParts } from "@furwell/core";
import { and, eq, inArray } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointments, businesses, clients, pets, services, settingsOf, staff } from "../db/schema.ts";
import { groomingSlots } from "./availability.ts";
import { cancelBooking, createBooking, type Appointment } from "./booking.ts";
import { normalizePhone } from "./messaging.ts";
import { notifyStaff } from "./push.ts";

/**
 * Reserve with Google (Actions Center) booking server v3 + feeds. Google doesn't know the pet's size,
 * so Google listings use medium-dog prices and times ("price varies by size") and a placeholder pet the groomer updates.
 */
export const googleBusinesses = (deps: Deps) => deps.db.select().from(businesses).then((l) => l.filter((b) => settingsOf(b).googleBooking && b.listed));

type GSlot = { merchant_id: string; service_id: string; start_sec: number | string; duration_sec: number | string; resources?: { staff_id?: string; staff_name?: string } };

async function context(deps: Deps, slot: GSlot) {
  const b = await deps.db.query.businesses.findFirst({ where: eq(businesses.id, slot.merchant_id) });
  if (!b || !settingsOf(b).googleBooking) return null;
  const svc = await deps.db.query.services.findFirst({ where: and(eq(services.id, slot.service_id), eq(services.businessId, b.id), eq(services.active, true)) });
  if (!svc || svc.careType !== "grooming") return null;
  const start = new Date(Number(slot.start_sec) * 1000).toISOString();
  return { b, svc, start, date: zonedParts(new Date(start), b.timezone).date };
}

async function slotsFor(deps: Deps, b: Business, serviceId: string, date: string, staffId?: string) {
  return (await groomingSlots(deps, b, { date, serviceIds: [serviceId], sizes: ["medium"], staffId, publicOnly: true })).slots;
}

export async function checkAvailability(deps: Deps, slot: GSlot) {
  const ctx = await context(deps, slot);
  if (!ctx) return { slot, count_available: 0 };
  const open = await slotsFor(deps, ctx.b, ctx.svc.id, ctx.date, slot.resources?.staff_id);
  return { slot, count_available: open.some((s) => s.start === ctx.start) ? 1 : 0 };
}

const status = (a: Appointment) => (a.status === "cancelled" ? "CANCELED" : a.status === "requested" ? "PENDING_MERCHANT_CONFIRMATION" : a.status === "no_show" ? "NO_SHOW" : "CONFIRMED");
const toG = (a: Appointment, slot: GSlot, user: unknown) => ({ booking_id: a.googleBookingId!, slot, user_information: user, status: status(a), payment_information: { prepayment_status: "PREPAYMENT_NOT_PROVIDED" } });

export async function createGoogleBooking(deps: Deps, req: { slot: GSlot; user_information: { user_id: string; given_name?: string; family_name?: string; telephone?: string; email?: string }; idempotency_token?: string }) {
  const bookingId = `g_${req.idempotency_token ?? crypto.randomUUID()}`;
  const dup = await deps.db.query.appointments.findFirst({ where: eq(appointments.googleBookingId, bookingId) });
  if (dup) return { booking: toG(dup as Appointment, req.slot, req.user_information) };
  const ctx = await context(deps, req.slot);
  if (!ctx) return { booking_failure: { cause: "SLOT_UNAVAILABLE" } };
  const { b, svc, start, date } = ctx;
  const open = (await slotsFor(deps, b, svc.id, date, req.slot.resources?.staff_id)).find((s) => s.start === start);
  if (!open) return { booking_failure: { cause: "SLOT_UNAVAILABLE" } };
  const u = req.user_information;
  const email = u.email?.toLowerCase() ?? null;
  const phone = normalizePhone(u.telephone);
  let cl = email ? await deps.db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.email, email)) }) : undefined;
  if (!cl) [cl] = await deps.db.insert(clients).values({ businessId: b.id, firstName: u.given_name ?? "Google", lastName: u.family_name ?? "customer", email, phone, source: "marketplace", notes: "Booked through Google" }).returning();
  const [pet] = await deps.db.insert(pets).values({ businessId: b.id, clientId: cl!.id, name: "Pet (from Google)", size: "medium", groomingNotes: "Booked on Google: confirm the pet's name, breed and size." }).returning();
  try {
    const r = await createBooking(deps, b, { careType: "grooming", clientId: cl!.id, petIds: [pet!.id], serviceIds: [svc.id], start, staffId: req.slot.resources?.staff_id ?? open.suggestedStaffId, source: "marketplace", notes: "Booked through Google. Price is for a medium dog; confirm the size." });
    const [a] = await deps.db.update(appointments).set({ googleBookingId: bookingId }).where(eq(appointments.id, r.appointment.id)).returning();
    await notifyStaff(deps, b.id, "New booking from Google", `${u.given_name ?? "A customer"} booked ${svc.name}. Confirm the pet details.`, { data: { appointmentId: a!.id } }).catch(() => 0);
    return { booking: toG(a as Appointment, req.slot, u) };
  } catch {
    return { booking_failure: { cause: "SLOT_UNAVAILABLE" } };
  }
}

export async function updateGoogleBooking(deps: Deps, req: { booking: { booking_id: string; status?: string; slot?: GSlot } }) {
  const a = await deps.db.query.appointments.findFirst({ where: eq(appointments.googleBookingId, req.booking.booking_id) });
  if (!a) return { booking_failure: { cause: "BOOKING_NOT_CANCELLABLE" } };
  const b = (await deps.db.query.businesses.findFirst({ where: eq(businesses.id, a.businessId) }))!;
  if (req.booking.status === "CANCELED") {
    try { const r = await cancelBooking(deps, b, a as Appointment, "customer", "Cancelled on Google"); return { booking: { booking_id: a.googleBookingId, status: status(r as Appointment) } }; }
    catch { return { booking_failure: { cause: "BOOKING_NOT_CANCELLABLE" } }; }
  }
  return { booking: { booking_id: a.googleBookingId, status: status(a as Appointment) } };
}

export async function googleBookingStatus(deps: Deps, bookingId: string) {
  const a = await deps.db.query.appointments.findFirst({ where: eq(appointments.googleBookingId, bookingId) });
  return a ? { booking_id: bookingId, booking_status: status(a as Appointment) } : { booking_id: bookingId, booking_status: "BOOKING_STATUS_UNSPECIFIED" };
}

/** Feeds Google pulls: merchants, services (medium-size price), and open slots for the next 14 days. */
export async function googleFeeds(deps: Deps) {
  const list = await googleBusinesses(deps);
  const ids = list.map((b) => b.id);
  const svc = ids.length ? await deps.db.select().from(services).where(and(inArray(services.businessId, ids), eq(services.careType, "grooming"), eq(services.active, true), eq(services.bookableOnline, true), eq(services.isAddon, false))) : [];
  const team = ids.length ? await deps.db.select().from(staff).where(inArray(staff.businessId, ids)) : [];
  const merchants = list.map((b) => ({ merchant_id: b.id, name: b.name, telephone: b.phone ?? undefined, url: `${deps.config.webUrl}/b/${b.slug}`, category: "pet_groomer",
    geo: { latitude: b.lat ?? undefined, longitude: b.lng ?? undefined, address: { street_address: b.address ?? "", locality: b.city ?? "", region: b.region ?? "", postal_code: b.postalCode ?? "", country: b.country } } }));
  const serviceFeed = svc.map((s) => ({ merchant_id: s.businessId, service_id: s.id, name: s.name, description: `${s.description} Price shown is for a medium dog and varies by size.`.trim(),
    price: { price_micros: s.price.medium * 10_000, currency_code: "USD" }, prepayment_type: "NOT_SUPPORTED" }));
  const availability = [];
  for (const b of list) {
    const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
    for (const s of svc.filter((x) => x.businessId === b.id)) {
      for (let i = 0; i < 14; i++) {
        for (const slot of await slotsFor(deps, b, s.id, addDaysIso(today, i))) {
          for (const sid of slot.staffIds) availability.push({ merchant_id: b.id, service_id: s.id, start_sec: Math.floor(Date.parse(slot.start) / 1000), duration_sec: s.duration.medium * 60, spots_total: 1, spots_open: 1, resources: { staff_id: sid, staff_name: team.find((t) => t.id === sid)?.name } });
        }
      }
    }
  }
  return { merchants, services: serviceFeed, availability };
}
