/**
 * Party rentals: stock by date, delivery fee by distance, booking, and the day's delivery and pickup run.
 * A rental is an appointment with careType "rental": checkIn = first day, checkOut = last day (both included),
 * startsAt = setup on the first day, endsAt = pickup on the last. Item lines carry quantities; delivery and the
 * damage waiver are their own lines so receipts and invoices show them.
 */
import { addDaysIso, DEFAULT_RENTAL_SETTINGS, deliveryFee, milesBetween, platformFee, rentalDays, rentalQuote, zonedToUtc, type RentalSettings } from "@furwell/core";
import { and, eq, gte, inArray, lte, notInArray, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointmentItems, appointments, clients, services } from "../db/schema.ts";
import { newRef } from "../lib/crypto.ts";
import { HttpError, notFound, pgConflict } from "../lib/http.ts";
import { locate } from "./routing.ts";
import { startOnlinePayment } from "./booking.ts";
import { sendToClient } from "./messaging.ts";

const INACTIVE = ["cancelled", "no_show"] as ("cancelled" | "no_show")[];
type Db = Deps["db"];

export const rentalSettingsOf = (b: Pick<Business, "settings">): RentalSettings => ({ ...DEFAULT_RENTAL_SETTINGS, ...(b.settings.rental ?? {}) });

/** Every active rental item with how many are free on every day from `from` to `to`. */
export async function rentalStock(deps: Pick<Deps, "db">, b: Pick<Business, "id">, q: { from: string; to: string; excludeAppointmentId?: string; publicOnly?: boolean }) {
  const items = await deps.db
    .select()
    .from(services)
    .where(and(eq(services.businessId, b.id), eq(services.careType, "rental"), eq(services.active, true), ...(q.publicOnly ? [eq(services.bookableOnline, true)] : [])))
    .orderBy(services.sort, services.name);
  const booked = await deps.db
    .select({ appointmentId: appointments.id, serviceId: appointmentItems.serviceId, quantity: appointmentItems.quantity, checkIn: appointments.checkIn, checkOut: appointments.checkOut })
    .from(appointmentItems)
    .innerJoin(appointments, eq(appointmentItems.appointmentId, appointments.id))
    .where(and(eq(appointments.businessId, b.id), eq(appointments.careType, "rental"), notInArray(appointments.status, INACTIVE), lte(appointments.checkIn, q.to), gte(appointments.checkOut, q.from)));
  const days: string[] = [];
  for (let d = q.from; d <= q.to && days.length < 31; d = addDaysIso(d, 1)) days.push(d);
  return items.map((s) => {
    // Free = stock minus the busiest day in the range.
    const out = Math.max(0, ...days.map((d) => booked.filter((x) => x.serviceId === s.id && x.appointmentId !== q.excludeAppointmentId && x.checkIn! <= d && x.checkOut! >= d).reduce((a, x) => a + x.quantity, 0)));
    return { id: s.id, name: s.name, category: s.category, description: s.description, price: s.price.medium, stock: s.stock, photoUrl: s.photoUrl, isAddon: s.isAddon, available: Math.max(0, s.stock - out) };
  });
}

export interface RentalRequest {
  from: string;
  to: string;
  items: { serviceId: string; quantity: number }[];
  address: string;
  zip?: string;
  waiver?: boolean;
}

/** Prices a rental, checks stock and works out delivery. Throws when an item is out or the address is too far. */
export async function priceRental(deps: Deps, b: Business, r: RentalRequest, opts: { publicOnly: boolean; excludeAppointmentId?: string; db?: Db } = { publicOnly: true }) {
  if (r.to < r.from) throw new HttpError(400, "The last day can't be before the first.", "bad_dates");
  if (rentalDays(r.from, r.to) > 14) throw new HttpError(400, "Rentals can be up to 14 days.", "bad_dates");
  const s = rentalSettingsOf(b);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(deps.now?.() ?? new Date());
  if (opts.publicOnly) {
    const set = b.settings;
    const earliest = addDaysIso(today, Math.ceil((set.minLeadMin ?? 0) / 1440));
    if (r.from < earliest) throw new HttpError(400, `Please book at least ${Math.ceil((set.minLeadMin ?? 0) / 1440) || 1} day${(set.minLeadMin ?? 0) > 1440 ? "s" : ""} ahead.`, "too_soon");
    if (r.from > addDaysIso(today, set.maxAdvanceDays ?? 365)) throw new HttpError(400, "That date is too far out to book online.", "too_far");
  } else if (r.from < today) throw new HttpError(400, "That date has passed.", "bad_dates");
  const merged = new Map<string, number>();
  for (const i of r.items) merged.set(i.serviceId, (merged.get(i.serviceId) ?? 0) + i.quantity);
  if (!merged.size) throw new HttpError(400, "Choose at least one rental.", "no_items");
  const stock = await rentalStock({ db: opts.db ?? deps.db }, b, { from: r.from, to: r.to, excludeAppointmentId: opts.excludeAppointmentId, publicOnly: opts.publicOnly });
  const chosen = [...merged].map(([id, quantity]) => {
    const item = stock.find((x) => x.id === id);
    if (!item) throw new HttpError(400, "One of those rentals isn't available.", "bad_item");
    if (quantity > item.available) throw new HttpError(409, item.available ? `Only ${item.available} ${item.name.toLowerCase()}${item.available === 1 ? " is" : "s are"} free those days.` : `${item.name} is booked those days.`, "sold_out");
    return { serviceId: id, name: item.name, price: item.price, quantity, isAddon: item.isAddon };
  });
  if (chosen.every((c) => c.isAddon)) throw new HttpError(400, "Add-ons go with a main rental.", "addon_only");
  // Delivery: by straight-line miles from the business when we can place both ends, else the flat charge.
  const where = await locate(deps, { address: r.address, zip: r.zip });
  let miles: number | null = null;
  let fee = s.deliveryBase;
  if (where.lat != null && where.lng != null && b.lat != null && b.lng != null) {
    miles = Math.round(milesBetween({ lat: b.lat, lng: b.lng }, { lat: where.lat, lng: where.lng }) * 10) / 10;
    const f = deliveryFee(miles, s);
    if (f == null) throw new HttpError(400, `${b.name} delivers up to ${s.deliveryMaxMiles} miles away. That address is about ${Math.round(miles)}.`, "outside_area");
    fee = f;
  }
  const q = rentalQuote(chosen, { from: r.from, to: r.to, delivery: fee, waiver: !!r.waiver, settings: s });
  return { ...q, miles, where, waiverPct: s.damageWaiverPct, depositPct: b.settings.depositPct, deposit: Math.round((q.total * b.settings.depositPct) / 100) };
}

export async function createRental(
  deps: Deps,
  b: Business,
  input: RentalRequest & { clientId: string; details?: Record<string, string | string[]>; notes?: string; source: "marketplace" | "booking_link" | "staff"; createdByUserId?: string; payOnline?: boolean },
) {
  if (!b.careTypes.includes("rental")) throw new HttpError(400, `${b.name} doesn't take rental bookings.`, "care_type_unavailable");
  const client = await deps.db.query.clients.findFirst({ where: and(eq(clients.id, input.clientId), eq(clients.businessId, b.id)) });
  if (!client) throw notFound("Client");
  const isPublic = input.source !== "staff";
  const s = rentalSettingsOf(b);
  try {
    const appt = await deps.db.transaction(async (tx) => {
      // One booking at a time per business, so the last bounce house can't go to two parties.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`rental:${b.id}`}))`);
      const q = await priceRental(deps, b, input, { publicOnly: isPublic, db: tx as unknown as Db });
      const fee = input.source === "marketplace" ? platformFee(q.total, deps.config.marketplaceFee) : 0;
      const [row] = await tx
        .insert(appointments)
        .values({
          ref: newRef(),
          businessId: b.id,
          clientId: client.id,
          careType: "rental",
          status: isPublic && !b.settings.autoConfirm ? "requested" : "confirmed",
          source: input.source,
          petCount: 0,
          checkIn: input.from,
          checkOut: input.to,
          startsAt: zonedToUtc(input.from, s.setupFromMin, b.timezone),
          endsAt: zonedToUtc(input.to, s.pickupFromMin, b.timezone),
          address: input.address,
          lat: q.where.lat,
          lng: q.where.lng,
          deliveryFee: q.delivery,
          damageWaiver: q.waiver,
          details: input.details ?? null,
          subtotal: q.total,
          platformFee: fee,
          depositDue: q.deposit,
          customerNotes: isPublic ? (input.notes ?? "") : "",
          staffNotes: isPublic ? "" : (input.notes ?? ""),
          createdByUserId: input.createdByUserId,
        })
        .returning();
      await tx.insert(appointmentItems).values([
        ...q.lines.map((l) => ({ appointmentId: row!.id, serviceId: l.serviceId, name: q.days > 1 ? `${l.name} (${q.days} days)` : l.name, unitPrice: l.unitPrice * l.days, quantity: l.quantity, amount: l.amount })),
        ...(q.delivery ? [{ appointmentId: row!.id, name: q.miles != null ? `Delivery and pickup (${q.miles} mi)` : "Delivery and pickup", unitPrice: q.delivery, quantity: 1, amount: q.delivery }] : []),
        ...(q.waiver ? [{ appointmentId: row!.id, name: `Damage waiver (${q.waiverPct}%)`, unitPrice: q.waiver, quantity: 1, amount: q.waiver }] : []),
      ]);
      return { row: row!, q };
    });
    // Keep the address on the client too, for next time.
    if (!client.address) await deps.db.update(clients).set({ address: input.address, lat: appt.q.where.lat, lng: appt.q.where.lng, zip: appt.q.where.zip }).where(eq(clients.id, client.id));
    const payment = input.payOnline ? await startOnlinePayment(deps, b, appt.row) : null;
    return { appointment: appt.row, quote: { ...appt.q, where: undefined }, payment };
  } catch (e) {
    throw pgConflict(e) ?? e;
  }
}

/** The crew's run for a day: drop-offs (first day) and pickups (last day), nearest-next from the warehouse. */
export async function rentalRun(deps: Deps, b: Business, date: string) {
  const rows = await deps.db
    .select()
    .from(appointments)
    .where(and(eq(appointments.businessId, b.id), eq(appointments.careType, "rental"), notInArray(appointments.status, [...INACTIVE, "requested" as const]), sql`(${appointments.checkIn} = ${date} or ${appointments.checkOut} = ${date})`));
  if (!rows.length) return [];
  const [items, people] = await Promise.all([
    deps.db.select().from(appointmentItems).where(inArray(appointmentItems.appointmentId, rows.map((r) => r.id))),
    deps.db.select().from(clients).where(inArray(clients.id, [...new Set(rows.map((r) => r.clientId))])),
  ]);
  const stops = rows.flatMap((a) => [
    ...(a.checkIn === date ? [{ type: "delivery" as const, a }] : []),
    ...(a.checkOut === date ? [{ type: "pickup" as const, a }] : []),
  ]);
  // Drop-offs come first (the party needs it up), each nearest to the last stop; pickups after, the same way.
  const ordered: typeof stops = [];
  for (const type of ["delivery", "pickup"] as const) {
    let at = b.lat != null && b.lng != null ? { lat: b.lat, lng: b.lng } : null;
    const left = stops.filter((x) => x.type === type);
    while (left.length) {
      let best = 0;
      if (at) {
        let bestD = Infinity;
        left.forEach((x, i) => { const d = x.a.lat != null && x.a.lng != null ? milesBetween(at!, { lat: x.a.lat, lng: x.a.lng }) : 1e6; if (d < bestD) { bestD = d; best = i; } });
      }
      const [next] = left.splice(best, 1);
      ordered.push(next!);
      if (next!.a.lat != null && next!.a.lng != null) at = { lat: next!.a.lat, lng: next!.a.lng };
    }
  }
  return ordered.map(({ type, a }) => {
    const c = people.find((p) => p.id === a.clientId);
    return {
      type,
      appointmentId: a.id,
      ref: a.ref,
      status: a.status,
      done: type === "delivery" ? !!a.deliveredAt : !!a.pickedUpAt,
      address: a.address,
      checkIn: a.checkIn,
      checkOut: a.checkOut,
      client: c ? { id: c.id, firstName: c.firstName, lastName: c.lastName, phone: c.phone } : null,
      items: items.filter((i) => i.appointmentId === a.id && i.serviceId).map((i) => ({ name: i.name, quantity: i.quantity })),
      details: a.details,
      notes: a.customerNotes,
      balance: Math.max(0, a.subtotal - a.amountPaid),
    };
  });
}

/** Crew steps: on the way (drop-off), set up, picked up. Each texts the customer once. */
export async function rentalStep(deps: Deps, b: Business, appointmentId: string, step: "on_way" | "delivered" | "picked_up") {
  const a = await deps.db.query.appointments.findFirst({ where: and(eq(appointments.id, appointmentId), eq(appointments.businessId, b.id), eq(appointments.careType, "rental")) });
  if (!a) throw notFound("Rental");
  if (INACTIVE.includes(a.status as "cancelled")) throw new HttpError(400, "That rental was cancelled.", "inactive");
  const c = (await deps.db.query.clients.findFirst({ where: eq(clients.id, a.clientId) }))!;
  const now = deps.now?.() ?? new Date();
  let set: Partial<typeof appointments.$inferInsert> = {};
  let text: string | null = null;
  if (step === "on_way") {
    if (a.enRouteAt) return a;
    set = { enRouteAt: now };
    text = `${b.name}: we're on the way with your rental. See you soon!`;
  } else if (step === "delivered") {
    if (a.deliveredAt) return a;
    set = { deliveredAt: now, status: "in_progress" };
    const due = a.subtotal - a.amountPaid;
    text = `${b.name}: your rental is set up. Have a great party!${due > 0 ? ` Balance due: $${(due / 100).toFixed(2)}.` : ""} We'll be back for pickup${a.checkOut === a.checkIn ? " this evening" : ` on ${a.checkOut}`}.`;
  } else {
    if (a.pickedUpAt) return a;
    if (!a.deliveredAt) throw new HttpError(400, "Mark it set up first.", "not_delivered");
    set = { pickedUpAt: now, status: "completed", completedAt: now };
    text = `${b.name}: we've picked up your rental. Thanks for choosing us!`;
  }
  const [row] = await deps.db.update(appointments).set({ ...set, updatedAt: now }).where(eq(appointments.id, a.id)).returning();
  if (text) await sendToClient(deps, b, c, text, { source: `rental_${step}` });
  return row!;
}
