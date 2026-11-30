import {
  addDaysIso,
  availableSlots,
  daycareSpotsLeft,
  freeUnits,
  quote,
  SIZE_ORDER,
  zonedToUtc,
  type PetSize,
  type PricedService,
  type StaffAvailabilityInput,
} from "@furwell/core";
import { and, eq, gt, inArray, lt, notInArray, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointments, lodgingUnits, services, serviceStaff, staff, staffHours, staffTimeOff } from "../db/schema.ts";
import { HttpError } from "../lib/http.ts";

const INACTIVE = ["cancelled", "no_show"] as ("cancelled" | "no_show")[];

export type ServiceRow = typeof services.$inferSelect;

export const toPriced = (s: ServiceRow): PricedService => ({ id: s.id, name: s.name, careType: s.careType, durationMin: s.duration, price: s.price });

/** Loads services by id for a business and checks they're bookable for this care type. */
export async function loadServices(deps: Deps, businessId: string, ids: string[], careType: ServiceRow["careType"], publicOnly: boolean) {
  if (!ids.length) throw new HttpError(400, "Choose at least one service.", "no_services");
  const rows = await deps.db.select().from(services).where(and(eq(services.businessId, businessId), inArray(services.id, ids)));
  if (rows.length !== new Set(ids).size) throw new HttpError(400, "One of those services isn't offered.", "bad_service");
  for (const s of rows) {
    if (!s.active || (publicOnly && !s.bookableOnline)) throw new HttpError(400, `${s.name} can't be booked online.`, "not_bookable");
    if (s.careType !== careType) throw new HttpError(400, `${s.name} isn't a ${careType} service.`, "bad_service");
  }
  if (rows.every((s) => s.isAddon)) throw new HttpError(400, "Add-ons need a main service.", "addon_only");
  return rows;
}

/** Staff who can do every selected grooming service. A service with no staff list = anyone. */
export async function eligibleStaffIds(deps: Deps, businessId: string, serviceIds: string[], publicOnly: boolean) {
  const all = await deps.db
    .select({ id: staff.id })
    .from(staff)
    .where(and(eq(staff.businessId, businessId), eq(staff.active, true), ...(publicOnly ? [eq(staff.bookableOnline, true)] : [])));
  const links = serviceIds.length ? await deps.db.select().from(serviceStaff).where(inArray(serviceStaff.serviceId, serviceIds)) : [];
  return all
    .map((s) => s.id)
    .filter((sid) =>
      serviceIds.every((svc) => {
        const allowed = links.filter((l) => l.serviceId === svc);
        return allowed.length === 0 || allowed.some((l) => l.staffId === sid);
      }),
    );
}

/** Builds the core engine's input for `staffIds` around a date window. */
export async function staffInputs(deps: Deps, staffIds: string[], from: Date, to: Date, excludeAppointmentId?: string): Promise<StaffAvailabilityInput[]> {
  if (!staffIds.length) return [];
  const [hours, off, busy] = await Promise.all([
    deps.db.select().from(staffHours).where(inArray(staffHours.staffId, staffIds)),
    deps.db.select().from(staffTimeOff).where(and(inArray(staffTimeOff.staffId, staffIds), lt(staffTimeOff.startsAt, to), gt(staffTimeOff.endsAt, from))),
    deps.db
      .select({ staffId: appointments.staffId, startsAt: appointments.startsAt, heldUntil: appointments.heldUntil, id: appointments.id })
      .from(appointments)
      .where(
        and(
          inArray(appointments.staffId, staffIds),
          eq(appointments.careType, "grooming"),
          notInArray(appointments.status, INACTIVE),
          lt(appointments.startsAt, to),
          gt(appointments.heldUntil, from),
        ),
      ),
  ]);
  return staffIds.map((id) => ({
    id,
    hours: hours.filter((h) => h.staffId === id).map((h) => ({ weekday: h.weekday, start: h.startMin, end: h.endMin })),
    timeOff: off.filter((o) => o.staffId === id).map((o) => ({ start: o.startsAt.toISOString(), end: o.endsAt.toISOString() })),
    busy: busy
      .filter((b) => b.staffId === id && b.id !== excludeAppointmentId)
      .map((b) => ({ start: b.startsAt!.toISOString(), end: b.heldUntil!.toISOString() })),
  }));
}

export interface GroomingQuery {
  date: string;
  serviceIds: string[];
  sizes: PetSize[];
  staffId?: string | null;
  publicOnly: boolean;
  excludeAppointmentId?: string;
}

/** Slots for a grooming visit: duration = sum over pets × services (by size), buffer = largest service buffer. */
export async function groomingSlots(deps: Deps, b: Business, q: GroomingQuery) {
  const svcs = await loadServices(deps, b.id, q.serviceIds, "grooming", q.publicOnly);
  const pets = (q.sizes.length ? q.sizes : ["medium" as PetSize]).map((size, i) => ({ id: String(i), name: "", size }));
  const qt = quote(pets, svcs.map(toPriced));
  const buffer = Math.max(0, ...svcs.map((s) => s.bufferMin));
  let ids = await eligibleStaffIds(deps, b.id, q.serviceIds, q.publicOnly);
  if (q.staffId) {
    if (!ids.includes(q.staffId)) return { durationMin: qt.durationMin, subtotal: qt.subtotal, slots: [] };
    ids = [q.staffId];
  }
  const from = zonedToUtc(q.date, 0, b.timezone);
  const to = zonedToUtc(addDaysIso(q.date, 1), 0, b.timezone);
  const inputs = await staffInputs(deps, ids, new Date(from.getTime() - 86_400_000), new Date(to.getTime() + 86_400_000), q.excludeAppointmentId);
  const slots = availableSlots({
    date: q.date,
    tz: b.timezone,
    durationMin: qt.durationMin,
    bufferAfterMin: buffer,
    staff: inputs,
    step: b.settings.slotStepMin,
    now: deps.now?.() ?? new Date(),
    minLeadMin: q.publicOnly ? b.settings.minLeadMin : 0,
    maxAdvanceDays: q.publicOnly ? b.settings.maxAdvanceDays : undefined,
  });
  return { durationMin: qt.durationMin, bufferMin: buffer, subtotal: qt.subtotal, slots };
}

export const largestSize = (sizes: PetSize[]) =>
  sizes.reduce<PetSize>((a, s) => (SIZE_ORDER.indexOf(s) > SIZE_ORDER.indexOf(a) ? s : a), "small");

export async function boardingUnits(deps: Deps, b: Business, q: { checkIn: string; checkOut: string; sizes: PetSize[]; excludeAppointmentId?: string }) {
  const units = await deps.db.select().from(lodgingUnits).where(and(eq(lodgingUnits.businessId, b.id), eq(lodgingUnits.active, true))).orderBy(lodgingUnits.sort, lodgingUnits.name);
  const stays = await deps.db
    .select({ id: appointments.id, unitId: appointments.unitId, checkIn: appointments.checkIn, checkOut: appointments.checkOut, petCount: appointments.petCount })
    .from(appointments)
    .where(
      and(
        eq(appointments.businessId, b.id),
        eq(appointments.careType, "boarding"),
        notInArray(appointments.status, INACTIVE),
        lt(appointments.checkIn, q.checkOut),
        gt(appointments.checkOut, q.checkIn),
      ),
    );
  return freeUnits(
    units,
    stays.filter((s) => s.id !== q.excludeAppointmentId).map((s) => ({ unitId: s.unitId, checkIn: s.checkIn!, checkOut: s.checkOut!, pets: s.petCount })),
    { checkIn: q.checkIn, checkOut: q.checkOut, largest: largestSize(q.sizes), pets: Math.max(1, q.sizes.length) },
  );
}

export async function daycareBooked(deps: Deps, businessId: string, date: string) {
  const [row] = await deps.db
    .select({ pets: sql<number>`coalesce(sum(${appointments.petCount}), 0)::int` })
    .from(appointments)
    .where(and(eq(appointments.businessId, businessId), eq(appointments.careType, "daycare"), eq(appointments.checkIn, date), notInArray(appointments.status, INACTIVE)));
  return row?.pets ?? 0;
}

export async function daycareDays(deps: Deps, b: Business, from: string, days: number) {
  const out: { date: string; spotsLeft: number }[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDaysIso(from, i);
    out.push({ date, spotsLeft: daycareSpotsLeft(b.settings.daycareCapacity, await daycareBooked(deps, b.id, date)) });
  }
  return out;
}
