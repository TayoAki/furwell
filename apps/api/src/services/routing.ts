import {
  addDaysIso, haversineKm, nextServiceDate, occurrences, optimizeOrder, planDay, scoopVisitPrice, serviceDays,
  travelAwareSlots, weekdayOf, zonedParts, zonedToUtc, zonesFor, type Frequency, type LatLng, type ServiceZone, type Slot, industryOf } from "@furwell/core";
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointmentItems, appointments, clients, pets, recurringPlans, services, serviceZones, settingsOf, staff, staffHours } from "../db/schema.ts";
import { newRef } from "../lib/crypto.ts";
import { HttpError, notFound } from "../lib/http.ts";
import { canMove, type Appointment } from "./booking.ts";
import { sendToClient } from "./messaging.ts";

type Client = typeof clients.$inferSelect;
type Plan = typeof recurringPlans.$inferSelect;
const OFF_ROUTE = ["cancelled", "no_show", "skipped"] as const;
const pt = (lat: number | null | undefined, lng: number | null | undefined): LatLng | null => (lat != null && lng != null ? { lat, lng } : null);
export const todayIn = (b: Business, now: Date) => zonedParts(now, b.timezone).date;
const localMin = (d: Date, tz: string) => zonedParts(d, tz).minutes;
const fmtTime = (d: Date, tz: string) => d.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });

/* ----------------------------------- zones ----------------------------------- */

export async function loadZones(deps: Deps, businessId: string): Promise<(ServiceZone & { color: string })[]> {
  const rows = await deps.db.select().from(serviceZones).where(and(eq(serviceZones.businessId, businessId), eq(serviceZones.active, true)));
  return rows.map((z) => ({ id: z.id, name: z.name, color: z.color, weekdays: z.weekdays, zips: z.zips, center: pt(z.centerLat, z.centerLng), radiusKm: z.radiusKm, staffId: z.staffId }));
}

/** Coverage for an address: which zones, which weekdays, and the default tech per weekday. */
export async function coverage(deps: Deps, businessId: string, where: { zip?: string | null; point?: LatLng | null }) {
  const zones = await loadZones(deps, businessId);
  const hit = zonesFor(zones, where);
  return {
    zonesDrawn: zones.length > 0,
    served: hit === null || hit.length > 0,
    zones: (hit ?? []).map((z) => ({ id: z.id, name: z.name, weekdays: z.weekdays })),
    weekdays: serviceDays(zones, where),
    staffFor: (weekday: number) => (hit ?? []).find((z) => !z.weekdays.length || z.weekdays.includes(weekday))?.staffId ?? null,
  };
}

/** Looks up an address and fills lat/lng/zip, unless the caller already gave coordinates. */
export async function locate(deps: Deps, p: { address?: string | null; zip?: string | null; lat?: number | null; lng?: number | null }) {
  // A ZIP at the end of the address ("…, Austin TX 78702") still matches ZIP-based areas with no map key.
  const typed = p.zip ?? p.address?.match(/\b(\d{5})(?:-\d{4})?\s*(?:,?\s*(?:USA|US|United States))?\s*$/i)?.[1] ?? null;
  if (p.lat != null && p.lng != null) return { lat: p.lat, lng: p.lng, zip: typed };
  if (!p.address) return { lat: null, lng: null, zip: typed };
  const g = await deps.geo.geocode(p.address);
  return { lat: g?.lat ?? null, lng: g?.lng ?? null, zip: typed ?? g?.zip ?? null };
}

/* ----------------------------------- plans ----------------------------------- */

export interface PlanInput {
  clientId: string;
  serviceId: string;
  dogCount: number;
  startDate?: string;
  weekdays?: number[];
  staffId?: string | null;
  pricePerVisit?: number;
  notes?: string;
  source: "marketplace" | "booking_link" | "staff";
  billing?: "per_visit" | "monthly" | "manual";
}

/** Plans generate visits this far ahead, and calendars/routes top them up on read. */
export const HORIZON_DAYS = 35;

export async function createPlan(deps: Deps, b: Business, input: PlanInput) {
  const now = deps.now?.() ?? new Date();
  const client = await deps.db.query.clients.findFirst({ where: and(eq(clients.id, input.clientId), eq(clients.businessId, b.id)) });
  if (!client) throw notFound("Client");
  const svc = await deps.db.query.services.findFirst({ where: and(eq(services.id, input.serviceId), eq(services.businessId, b.id)) });
  if (!svc || !svc.active) throw new HttpError(400, "That service isn't offered.", "bad_service");
  if (svc.careType !== "scoop" || !svc.frequency) throw new HttpError(400, "Plans are for yard services with a frequency.", "bad_service");
  if (input.source !== "staff" && !svc.bookableOnline) throw new HttpError(400, `${svc.name} can't be booked online.`, "not_bookable");
  if (!b.careTypes.includes("scoop")) throw new HttpError(400, `${b.name} doesn't offer yard service.`, "care_type_unavailable");

  const cov = await coverage(deps, b.id, { zip: client.zip, point: pt(client.lat, client.lng) });
  if (cov.zonesDrawn && !client.zip && !pt(client.lat, client.lng)) throw new HttpError(400, "Add the client's address (or ZIP) so we can check the service area.", "no_address");
  if (!cov.served) throw new HttpError(400, `${b.name} doesn't service that address yet.`, "outside_area");

  const frequency = svc.frequency as Frequency;
  const today = todayIn(b, now);
  const earliest = input.startDate && input.startDate > today ? input.startDate : addDaysIso(today, input.source === "staff" ? 0 : 1);
  let weekdays = (input.weekdays ?? []).filter((d) => cov.weekdays.includes(d));
  if (input.weekdays?.length && !weekdays.length) throw new HttpError(400, "We're not in that area on those days.", "not_service_day");
  if (!weekdays.length && frequency !== "once" && frequency !== "monthly") {
    const days = cov.weekdays;
    weekdays = frequency === "twice_weekly" ? spread(days) : [weekdayOf(nextServiceDate(earliest, days))];
  }
  const startDate = nextServiceDate(earliest, frequency === "once" || frequency === "monthly" ? cov.weekdays : weekdays);
  const staffId = input.staffId ?? cov.staffFor(weekdayOf(startDate));

  const [plan] = await deps.db.insert(recurringPlans).values({
    businessId: b.id, clientId: client.id, serviceId: svc.id, careType: "scoop", staffId, frequency, weekdays, startDate,
    dogCount: input.dogCount, pricePerVisit: input.pricePerVisit ?? scoopVisitPrice(svc.price, input.dogCount),
    source: input.source, notes: input.notes ?? "", billing: input.billing ?? settingsOf(b).scoopBilling,
  }).returning();
  await generateVisits(deps, b, plan!, addDaysIso(today, HORIZON_DAYS), input.source !== "staff" && !b.settings.autoConfirm ? "requested" : "confirmed");
  return plan!;
}

/** Two service days as far apart in the week as possible (Mon/Thu rather than Mon/Tue). */
function spread(days: number[]) {
  if (days.length <= 2) return days.length ? (days.length === 1 ? days : days) : [1, 4];
  let best: [number, number] = [days[0]!, days[1]!];
  let gap = -1;
  for (const a of days) for (const c of days) {
    if (c <= a) continue;
    const g = Math.min(c - a, 7 - (c - a));
    if (g > gap) { gap = g; best = [a, c]; }
  }
  return best;
}

/** Creates the plan's visits from where it last left off through `through`. Idempotent per plan and day. */
export async function generateVisits(deps: Deps, b: Business, plan: Plan, through: string, status: "confirmed" | "requested" = "confirmed") {
  if (plan.status !== "active") return 0;
  const from = plan.generatedThrough ? addDaysIso(plan.generatedThrough, 1) : plan.startDate;
  if (from > through) return 0;
  const dates = occurrences({ frequency: plan.frequency as Frequency, weekdays: plan.weekdays, startDate: plan.startDate, endDate: plan.endDate }, from, through);
  const svc = await deps.db.query.services.findFirst({ where: eq(services.id, plan.serviceId) });
  let made = 0;
  if (dates.length && svc) {
    const rows = await deps.db.insert(appointments).values(dates.map((d) => ({
      ref: newRef(), businessId: b.id, clientId: plan.clientId, careType: "scoop" as const, status, source: plan.source,
      staffId: plan.staffId, checkIn: d, petCount: plan.dogCount, subtotal: plan.pricePerVisit, planId: plan.id,
    }))).onConflictDoNothing().returning({ id: appointments.id });
    if (rows.length) {
      await deps.db.insert(appointmentItems).values(rows.map((r) => ({
        appointmentId: r.id, petId: null, serviceId: svc.id, name: `${svc.name} · ${plan.dogCount} dog${plan.dogCount === 1 ? "" : "s"}`,
        unitPrice: plan.pricePerVisit, quantity: 1, amount: plan.pricePerVisit,
      })));
    }
    made = rows.length;
  }
  await deps.db.update(recurringPlans).set({ generatedThrough: through }).where(eq(recurringPlans.id, plan.id));
  return made;
}

/** Tops up every active plan so visits exist through `through` (capped at a year out). */
export async function ensurePlanVisits(deps: Deps, b: Business, through: string) {
  const today = todayIn(b, deps.now?.() ?? new Date());
  const cap = addDaysIso(today, 366);
  const target = through > cap ? cap : through < addDaysIso(today, HORIZON_DAYS) ? addDaysIso(today, HORIZON_DAYS) : through;
  const due = await deps.db.select().from(recurringPlans).where(and(
    eq(recurringPlans.businessId, b.id), eq(recurringPlans.status, "active"),
    or(isNull(recurringPlans.generatedThrough), lt(recurringPlans.generatedThrough, target)),
  ));
  for (const p of due) await generateVisits(deps, b, p, target);
}

/** Pause, resume, cancel or change a plan. Future visits that haven't started are replaced. */
export async function updatePlan(deps: Deps, b: Business, plan: Plan, patch: Partial<Pick<Plan, "status" | "staffId" | "weekdays" | "dogCount" | "pricePerVisit" | "notes" | "endDate" | "billing" | "cancelReason">>) {
  const today = todayIn(b, deps.now?.() ?? new Date());
  const schedule = patch.status !== undefined || patch.weekdays !== undefined || patch.staffId !== undefined || patch.dogCount !== undefined || patch.pricePerVisit !== undefined || patch.endDate !== undefined;
  const next = { ...plan, ...patch };
  if (patch.dogCount !== undefined && patch.pricePerVisit === undefined) {
    const svc = await deps.db.query.services.findFirst({ where: eq(services.id, plan.serviceId) });
    if (svc) next.pricePerVisit = scoopVisitPrice(svc.price, patch.dogCount);
  }
  if (schedule) {
    // Drop upcoming visits nobody has touched yet; they'll be regenerated from the new settings.
    await deps.db.delete(appointments).where(and(eq(appointments.planId, plan.id), gte(appointments.checkIn, today), inArray(appointments.status, ["confirmed", "requested"]), isNull(appointments.enRouteAt)));
    const kept = await deps.db.select({ d: sql<string>`max(${appointments.checkIn})` }).from(appointments).where(eq(appointments.planId, plan.id));
    next.generatedThrough = kept[0]?.d && kept[0].d >= today ? kept[0].d : addDaysIso(today, -1);
  }
  const [row] = await deps.db.update(recurringPlans).set({
    status: next.status, staffId: next.staffId, weekdays: next.weekdays, dogCount: next.dogCount, pricePerVisit: next.pricePerVisit,
    notes: next.notes, endDate: next.endDate, generatedThrough: next.generatedThrough, billing: next.billing,
    ...(patch.status && patch.status !== plan.status ? { statusChangedAt: deps.now?.() ?? new Date(), cancelReason: patch.status === "cancelled" ? patch.cancelReason ?? null : null } : {}),
  }).where(eq(recurringPlans.id, plan.id)).returning();
  if (row!.status === "active") await generateVisits(deps, b, row!, addDaysIso(today, HORIZON_DAYS));
  return row!;
}

/* ----------------------------------- routes ----------------------------------- */

export interface RouteStop {
  id: string; ref: string; careType: Appointment["careType"]; status: Appointment["status"];
  client: { id: string; name: string; phone: string | null; address: string | null; gateCode: string | null; accessNotes: string };
  pets: string[]; services: string[]; subtotal: number;
  point: LatLng | null; fixedStart: string | null; routeOrder: number | null;
  driveMin: number; km: number; arrive: string; start: string; depart: string; late: boolean;
  enRouteAt: Date | null; etaAt: Date | null; completedAt: Date | null; proofPhotoUrl: string | null;
}

/**
 * Every tech's route for a day: timed grooming visits in time order, then yard visits in route order,
 * with drive time, distance and ETAs from the van's base. Visits nobody is assigned to come back separately.
 */
export async function dayRoutes(deps: Deps, b: Business, date: string, onlyStaffId?: string | null) {
  await ensurePlanVisits(deps, b, date);
  const from = zonedToUtc(date, 0, b.timezone);
  const to = zonedToUtc(addDaysIso(date, 1), 0, b.timezone);
  const rows = await deps.db.select({ a: appointments, c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId)).where(and(
    eq(appointments.businessId, b.id),
    notInArray(appointments.status, [...OFF_ROUTE]),
    or(
      and(eq(appointments.careType, "grooming"), gte(appointments.startsAt, from), lt(appointments.startsAt, to)),
      and(eq(appointments.careType, "scoop"), eq(appointments.checkIn, date)),
    ),
    onlyStaffId ? eq(appointments.staffId, onlyStaffId) : undefined,
  )).orderBy(asc(appointments.startsAt), asc(appointments.routeOrder), asc(appointments.createdAt));

  const ids = rows.map((r) => r.a.id);
  const [items, people, hours] = await Promise.all([
    ids.length ? deps.db.select({ appointmentId: appointmentItems.appointmentId, name: appointmentItems.name, pet: pets.name }).from(appointmentItems).leftJoin(pets, eq(pets.id, appointmentItems.petId)).where(inArray(appointmentItems.appointmentId, ids)) : [],
    deps.db.select().from(staff).where(eq(staff.businessId, b.id)),
    deps.db.select().from(staffHours).innerJoin(staff, eq(staff.id, staffHours.staffId)).where(and(eq(staff.businessId, b.id), eq(staffHours.weekday, weekdayOf(date)))),
  ]);
  const bizBase = pt(b.lat, b.lng);

  const routes = [];
  const groups = new Map<string, typeof rows>();
  for (const r of rows) { const k = r.a.staffId ?? ""; groups.set(k, [...(groups.get(k) ?? []), r]); }
  for (const [sid, list] of groups) {
    if (!sid) continue;
    const s = people.find((p) => p.id === sid);
    if (!s) continue;
    const timed = list.filter((r) => r.a.careType === "grooming");
    const flex = list.filter((r) => r.a.careType !== "grooming").sort((x, y) => (x.a.routeOrder ?? 1e9) - (y.a.routeOrder ?? 1e9));
    const ordered = [...timed, ...flex];
    const base = pt(s.baseLat, s.baseLng) ?? bizBase ?? pt(ordered.find((r) => pt(r.c.lat, r.c.lng))?.c.lat, ordered.find((r) => pt(r.c.lat, r.c.lng))?.c.lng);
    const points: LatLng[] = base ? [base] : [];
    const idx = ordered.map((r) => { const p = pt(r.c.lat, r.c.lng); if (!p || !base) return -1; points.push(p); return points.length - 1; });
    const m = points.length ? await deps.geo.matrix(points) : [];
    // Stops without coordinates get a virtual matrix row of zeros so the plan still flows.
    const size = points.length + 1;
    const full = Array.from({ length: size }, (_, i) => Array.from({ length: size }, (_, j) => (i < points.length && j < points.length ? m[i]![j]! : 0)));
    const ghost = points.length;
    const dayStart = Math.min(...hours.filter((h) => h.staff.id === sid).map((h) => h.staff_hours.startMin), timed.length ? localMin(timed[0]!.a.startsAt!, b.timezone) - (full[0]?.[idx[0]! < 0 ? ghost : idx[0]!] ?? 0) : 8 * 60);
    const startMin = Number.isFinite(dayStart) ? dayStart : 8 * 60;
    const plan = planDay(full, base ? 0 : ghost, startMin, ordered.map((r, i) => ({
      at: idx[i]! < 0 ? ghost : idx[i]!,
      serviceMin: r.a.careType === "grooming" ? Math.round((r.a.endsAt!.getTime() - r.a.startsAt!.getTime()) / 60_000) : 15,
      fixedStartMin: r.a.careType === "grooming" ? localMin(r.a.startsAt!, b.timezone) : null,
    })), base ? 0 : undefined);
    const at = (min: number) => zonedToUtc(date, min, b.timezone).toISOString();
    let prev = base;
    const stops: RouteStop[] = ordered.map((r, i) => {
      const p = pt(r.c.lat, r.c.lng);
      const km = prev && p ? Math.round(haversineKm(prev, p) * 13.5) / 10 : 0; // road ≈ 1.35 × straight line
      if (p) prev = p;
      const st = plan.stops[i]!;
      const its = items.filter((x) => x.appointmentId === r.a.id);
      return {
        id: r.a.id, ref: r.a.ref, careType: r.a.careType, status: r.a.status,
        client: { id: r.c.id, name: `${r.c.firstName} ${r.c.lastName}`.trim(), phone: r.c.phone, address: r.c.address, gateCode: r.c.gateCode, accessNotes: r.c.accessNotes },
        pets: [...new Set(its.map((x) => x.pet).filter((x): x is string => !!x))], services: its.map((x) => x.name), subtotal: r.a.subtotal,
        point: p, fixedStart: r.a.startsAt?.toISOString() ?? null, routeOrder: r.a.routeOrder,
        driveMin: st.driveMin, km, arrive: at(st.arriveMin), start: at(st.startMin), depart: at(st.departMin), late: st.late,
        enRouteAt: r.a.enRouteAt, etaAt: r.a.etaAt, completedAt: r.a.completedAt, proofPhotoUrl: r.a.proofPhotoUrl,
      };
    });
    const homeKm = prev && base ? Math.round(haversineKm(prev, base) * 13.5) / 10 : 0;
    routes.push({
      staff: { id: s.id, name: s.name, color: s.color, vehicle: s.vehicle },
      base: base ? { ...base, address: s.baseAddress ?? b.address } : null,
      stops,
      totals: { stops: stops.length, driveMin: plan.driveMin, km: Math.round((stops.reduce((t, x) => t + x.km, 0) + homeKm) * 10) / 10, finish: at(plan.finishMin), revenue: stops.reduce((t, x) => t + x.subtotal, 0) },
    });
  }
  const unassigned = (groups.get("") ?? []).map((r) => ({ id: r.a.id, ref: r.a.ref, careType: r.a.careType, client: `${r.c.firstName} ${r.c.lastName}`.trim(), address: r.c.address, point: pt(r.c.lat, r.c.lng), subtotal: r.a.subtotal }));
  return { date, timezone: b.timezone, maps: deps.geo.live ? "live" : "estimated", routes, unassigned };
}

/** Puts a tech's yard visits for the day in the shortest driving order (after any timed grooming). */
export async function optimizeRoute(deps: Deps, b: Business, date: string, staffId: string) {
  const s = await deps.db.query.staff.findFirst({ where: and(eq(staff.id, staffId), eq(staff.businessId, b.id)) });
  if (!s) throw notFound("Staff member");
  const day = await dayRoutes(deps, b, date, staffId);
  const route = day.routes[0];
  if (!route) return { changed: 0, before: 0, after: 0 };
  const timed = route.stops.filter((x) => x.careType === "grooming");
  const flex = route.stops.filter((x) => x.careType !== "grooming" && x.status !== "completed" && x.status !== "in_progress");
  const located = flex.filter((x) => x.point);
  const startPoint = [...timed].reverse().find((x) => x.point)?.point ?? route.base;
  if (!startPoint || located.length < 2) return { changed: 0, before: route.totals.driveMin, after: route.totals.driveMin };
  const pts: LatLng[] = [startPoint, ...located.map((x) => x.point!), ...(route.base ? [route.base] : [])];
  const m = await deps.geo.matrix(pts);
  const order = optimizeOrder(m, 0, located.map((_, i) => i + 1), route.base ? pts.length - 1 : undefined);
  const done = route.stops.filter((x) => x.careType !== "grooming" && (x.status === "completed" || x.status === "in_progress"));
  const finalOrder = [...done, ...order.map((i) => located[i - 1]!), ...flex.filter((x) => !x.point)];
  await deps.db.transaction(async (tx) => {
    for (const [i, st] of finalOrder.entries()) await tx.update(appointments).set({ routeOrder: i + 1 }).where(eq(appointments.id, st.id));
  });
  const after = await dayRoutes(deps, b, date, staffId);
  return { changed: finalOrder.length, before: route.totals.driveMin, after: after.routes[0]?.totals.driveMin ?? 0 };
}

/* ------------------------------- in the field ------------------------------- */

async function clientOf(deps: Deps, a: Appointment) {
  const c = await deps.db.query.clients.findFirst({ where: eq(clients.id, a.clientId) });
  if (!c) throw notFound("Client");
  return c;
}

/**
 * Texts the client (or emails when there's no mobile). Returns the channel that actually delivered,
 * or null when nothing could, so the app can offer to send it from the phone instead.
 */
async function tell(deps: Deps, b: Business, c: Client, subject: string, text: string) {
  return (await sendToClient(deps, b, c, text, { source: "field", subject })).delivered;
}

async function petNames(deps: Deps, a: Appointment) {
  const rows = await deps.db.select({ name: pets.name }).from(appointmentItems).innerJoin(pets, eq(pets.id, appointmentItems.petId)).where(eq(appointmentItems.appointmentId, a.id));
  return [...new Set(rows.map((r) => r.name))];
}

/**
 * "On my way": estimates the drive from where the tech is (or their previous stop / base),
 * saves the ETA and texts the client (email if there's no mobile number).
 */
export async function onMyWay(deps: Deps, b: Business, a: Appointment, from?: LatLng | null) {
  if (a.careType !== "grooming" && a.careType !== "scoop") throw new HttpError(400, "On my way is for mobile and yard visits.", "bad_care_type");
  if (!["confirmed", "checked_in"].includes(a.status)) throw new HttpError(409, "This visit isn't waiting to start.", "bad_status");
  const now = deps.now?.() ?? new Date();
  const c = await clientOf(deps, a);
  const dest = pt(c.lat, c.lng);
  let origin = from ?? null;
  if (!origin && a.staffId) {
    const s = await deps.db.query.staff.findFirst({ where: eq(staff.id, a.staffId) });
    origin = pt(s?.baseLat, s?.baseLng) ?? pt(b.lat, b.lng);
  }
  const minutes = origin && dest ? (await deps.geo.matrix([origin, dest]))[0]![1]! : null;
  const eta = minutes != null ? new Date(now.getTime() + minutes * 60_000) : null;
  const [row] = await deps.db.update(appointments).set({ enRouteAt: now, etaAt: eta, updatedAt: now }).where(eq(appointments.id, a.id)).returning();
  const s = a.staffId ? await deps.db.query.staff.findFirst({ where: eq(staff.id, a.staffId) }) : null;
  const who = s ? `${s.name} from ${b.name}` : b.name;
  const ind = industryOf(b.industry);
  const what = a.careType === "scoop" ? `your ${ind.terms.place}` : (await petNames(deps, a)).join(" & ") || `your ${ind.terms.subject ?? "visit"}`;
  const text = `Hi ${c.firstName}, ${who} is on the way for ${what}.${eta ? ` ETA about ${fmtTime(eta, b.timezone)}.` : ""}`;
  const via = await tell(deps, b, c, `${b.name} is on the way`, text);
  return { appointment: row!, etaAt: eta, minutes, sentVia: via, message: text };
}

/** Finishes a visit. Yard visits send the client a "yard's clean" note with the proof photo. */
export async function completeVisit(deps: Deps, b: Business, a: Appointment, p: { proofPhotoUrl?: string | null; note?: string }) {
  if (!canMove(a, "completed")) throw new HttpError(409, a.status === "confirmed" ? (industryOf(b.industry).key === "pets" ? "Check the pet in first." : "Check in first.") : "This visit can't be completed.", "bad_status");
  const now = deps.now?.() ?? new Date();
  const [row] = await deps.db.update(appointments).set({
    status: "completed", completedAt: now, updatedAt: now, proofPhotoUrl: p.proofPhotoUrl ?? a.proofPhotoUrl,
    staffNotes: p.note ? [a.staffNotes, p.note].filter(Boolean).join("\n") : a.staffNotes,
  }).where(eq(appointments.id, a.id)).returning();
  let via: "sms" | "email" | null = null;
  let message: string | null = null;
  if (a.careType === "scoop") {
    const c = await clientOf(deps, a);
    const ind = industryOf(b.industry);
    const done = ind.key === "pets" ? "your yard is all clean and the gate is closed." : `${ind.terms.doneTitle.charAt(0).toLowerCase()}${ind.terms.doneTitle.slice(1)}.`;
    message = `${b.name}: ${done}${p.proofPhotoUrl ? ` Photo: ${p.proofPhotoUrl}` : ""}${p.note ? ` Note: ${p.note}` : ""}`;
    via = await tell(deps, b, c, ind.terms.doneTitle, message);
    // Per-visit plans: charge the card on file now (the automations pass retries anything missed).
    const { billVisit } = await import("./yard-billing.ts");
    await billVisit(deps, b, row!, todayIn(b, now)).catch((e) => console.error("[yard billing]", e));
  }
  return { appointment: row!, sentVia: via, message };
}

/** Skips a visit (locked gate, storm, dog out in the yard) and tells the client why. No charge. */
export async function skipVisit(deps: Deps, b: Business, a: Appointment, reason: string) {
  if (!["confirmed", "requested"].includes(a.status)) throw new HttpError(409, "Only upcoming visits can be skipped.", "bad_status");
  const now = deps.now?.() ?? new Date();
  const [row] = await deps.db.update(appointments).set({ status: "skipped", cancelReason: reason, cancelledAt: now, updatedAt: now }).where(eq(appointments.id, a.id)).returning();
  const c = await clientOf(deps, a);
  const message = `${b.name}: we couldn't do today's visit (${reason}). You won't be charged for it.`;
  const via = await tell(deps, b, c, `Visit skipped`, message);
  return { appointment: row!, sentVia: via, message };
}

/** Moves a yard visit to another tech and/or day. */
export async function assignVisit(deps: Deps, b: Business, a: Appointment, p: { staffId?: string | null; date?: string }) {
  if (a.careType !== "scoop") throw new HttpError(400, "Use reschedule for timed visits.", "bad_care_type");
  if (p.staffId) {
    const s = await deps.db.query.staff.findFirst({ where: and(eq(staff.id, p.staffId), eq(staff.businessId, b.id)) });
    if (!s) throw notFound("Staff member");
  }
  const [row] = await deps.db.update(appointments).set({
    ...(p.staffId !== undefined ? { staffId: p.staffId } : {}),
    ...(p.date ? { checkIn: p.date } : {}),
    routeOrder: null, updatedAt: new Date(),
  }).where(eq(appointments.id, a.id)).returning();
  return row!;
}

/* ------------------------------ mobile grooming slots ------------------------------ */

/**
 * Narrows grooming slots to ones the van can drive to, given each groomer's other visits that day.
 * Points are looked up once through the matrix so Mapbox drive times are used when configured.
 */
export async function filterSlotsByTravel(deps: Deps, b: Business, date: string, slots: Slot[], dest: LatLng, excludeAppointmentId?: string) {
  const staffIds = [...new Set(slots.flatMap((s) => s.staffIds))];
  if (!staffIds.length) return [];
  const from = zonedToUtc(addDaysIso(date, -1), 0, b.timezone);
  const to = zonedToUtc(addDaysIso(date, 2), 0, b.timezone);
  const [rows, people] = await Promise.all([
    deps.db.select({ id: appointments.id, staffId: appointments.staffId, s: appointments.startsAt, e: appointments.heldUntil, lat: clients.lat, lng: clients.lng })
      .from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId))
      .where(and(inArray(appointments.staffId, staffIds), eq(appointments.careType, "grooming"), notInArray(appointments.status, [...OFF_ROUTE]), gte(appointments.startsAt, from), lte(appointments.startsAt, to), ne(appointments.id, excludeAppointmentId ?? "00000000-0000-0000-0000-000000000000"))),
    deps.db.select().from(staff).where(inArray(staff.id, staffIds)),
  ]);
  const bases = Object.fromEntries(people.map((s) => [s.id, pt(s.baseLat, s.baseLng) ?? pt(b.lat, b.lng)]));
  const all: LatLng[] = [dest];
  const key = (p: LatLng) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const index = new Map([[key(dest), 0]]);
  const add = (p: LatLng | null) => { if (p && !index.has(key(p))) { index.set(key(p), all.length); all.push(p); } };
  Object.values(bases).forEach(add);
  rows.forEach((r) => add(pt(r.lat, r.lng)));
  const m = await deps.geo.matrix(all);
  const drive = (a: LatLng, c: LatLng) => m[index.get(key(a))!]![index.get(key(c))!]!;
  const days = Object.fromEntries(staffIds.map((id) => [id, rows.filter((r) => r.staffId === id).map((r) => ({ start: r.s!.getTime(), end: r.e!.getTime(), point: pt(r.lat, r.lng) }))]));
  return travelAwareSlots(slots, dest, days, bases, drive);
}
