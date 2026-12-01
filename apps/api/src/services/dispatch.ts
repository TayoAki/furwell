import { addDaysIso, haversineKm, weekdayOf, zonedToUtc, type Slot } from "@furwell/core";
import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointments, clients, settingsOf, staff, staffHours } from "../db/schema.ts";
import { filterSlotsByTravel } from "./routing.ts";

/**
 * Picks the best groomer for a chosen time among those free then:
 * the client's usual groomer, then the lightest day, then the least extra driving (mobile).
 * Returns the reason in plain words so staff can see why.
 */
export async function pickGroomer(deps: Deps, b: Business, p: { date: string; slot: Slot; clientId: string }) {
  const ids = p.slot.staffIds;
  if (ids.length <= 1) return { staffId: ids[0] ?? p.slot.suggestedStaffId, reason: "only groomer free then" };
  const db = deps.db;
  const [last] = await db.select({ staffId: appointments.staffId }).from(appointments).where(and(eq(appointments.clientId, p.clientId), eq(appointments.careType, "grooming"), eq(appointments.status, "completed"))).orderBy(desc(appointments.startsAt)).limit(1);
  const from = zonedToUtc(p.date, 0, b.timezone), to = zonedToUtc(addDaysIso(p.date, 1), 0, b.timezone);
  const load = await db.select({ staffId: appointments.staffId, mins: sql<number>`coalesce(sum(extract(epoch from (${appointments.endsAt} - ${appointments.startsAt})) / 60), 0)::int` }).from(appointments)
    .where(and(inArray(appointments.staffId, ids), eq(appointments.careType, "grooming"), sql`${appointments.status} not in ('cancelled','no_show')`, gte(appointments.startsAt, from), lt(appointments.startsAt, to))).groupBy(appointments.staffId);
  let drive: Record<string, number> = {};
  const cl = await db.query.clients.findFirst({ where: eq(clients.id, p.clientId) });
  if (cl?.lat != null && cl.lng != null && b.kind !== "salon" && b.kind !== "facility") {
    const per = await filterSlotsByTravel(deps, b, p.date, ids.map((id) => ({ ...p.slot, staffIds: [id], suggestedStaffId: id })), { lat: cl.lat, lng: cl.lng });
    drive = Object.fromEntries(per.map((s) => [s.suggestedStaffId, s.addedDriveMin]));
  }
  const scored = ids.map((id) => {
    const mins = load.find((l) => l.staffId === id)?.mins ?? 0;
    const score = (last?.staffId === id ? 3 : 0) - mins / 120 - (drive[id] ?? 0) / 10;
    return { id, score, mins, usual: last?.staffId === id, drive: drive[id] };
  }).sort((a, b2) => b2.score - a.score);
  const w = scored[0]!;
  const reason = [w.usual && "their usual groomer", `${Math.round(w.mins / 60 * 10) / 10}h booked that day`, w.drive != null && `${w.drive} min extra driving`].filter(Boolean).join(", ");
  return { staffId: w.id, reason };
}

/** Puts unassigned yard visits on the route of the working tech whose route (base or stops) is closest. */
export async function dispatchYard(deps: Deps, b: Business, date: string) {
  const db = deps.db;
  const open = await db.select({ a: appointments, c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId))
    .where(and(eq(appointments.businessId, b.id), eq(appointments.careType, "scoop"), eq(appointments.checkIn, date), isNull(appointments.staffId), inArray(appointments.status, ["confirmed", "requested"])));
  if (!open.length) return 0;
  const working = await db.select({ s: staff }).from(staff).innerJoin(staffHours, eq(staffHours.staffId, staff.id)).where(and(eq(staff.businessId, b.id), eq(staff.active, true), eq(staffHours.weekday, weekdayOf(date))));
  const techs = [...new Map(working.map((w) => [w.s.id, w.s])).values()];
  if (!techs.length) return 0;
  const day = await db.select({ staffId: appointments.staffId, lat: clients.lat, lng: clients.lng }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId))
    .where(and(eq(appointments.businessId, b.id), eq(appointments.checkIn, date), eq(appointments.careType, "scoop"), sql`${appointments.staffId} is not null`));
  let n = 0;
  for (const { a, c } of open) {
    const pt = c.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null;
    const best = techs.map((t) => {
      const pts = [...(t.baseLat != null && t.baseLng != null ? [{ lat: t.baseLat, lng: t.baseLng }] : []), ...day.filter((d) => d.staffId === t.id && d.lat != null).map((d) => ({ lat: d.lat!, lng: d.lng! }))];
      const km = pt && pts.length ? Math.min(...pts.map((q) => haversineKm(pt, q))) : 999;
      const count = day.filter((d) => d.staffId === t.id).length;
      return { t, km, count, score: km + count * 0.5 };
    }).sort((x, y) => x.score - y.score)[0]!;
    await db.update(appointments).set({ staffId: best.t.id, assignReason: best.km < 999 ? `closest route (${Math.round(best.km * 10) / 10} km), ${best.count} stops already` : `lightest route (${best.count} stops)` }).where(eq(appointments.id, a.id));
    day.push({ staffId: best.t.id, lat: c.lat, lng: c.lng });
    n++;
  }
  return n;
}

export const autoDispatchOn = (b: Business) => settingsOf(b).autoDispatch;
