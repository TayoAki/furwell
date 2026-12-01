/**
 * Routing for mobile groomers and pooper scoopers: distances, drive-time estimates,
 * service areas, route order, ETAs, travel-aware slots and recurring visit dates.
 * Pure functions: the API swaps in a real drive-time matrix (Mapbox) when it has a key.
 */
import { addDaysIso, daysBetween, weekdayOf } from "./time.ts";
import type { Slot } from "./scheduling.ts";

export interface LatLng { lat: number; lng: number }
/** Minutes to drive from point i to point j. */
export type TravelMatrix = number[][];

const R_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: LatLng, b: LatLng) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Drive-time guess with no map provider: straight-line distance × 1.35 for real roads,
 * at 40 km/h average in town, plus 3 minutes to park and walk up. 0 for the same spot.
 */
export function estimateDriveMin(a: LatLng, b: LatLng) {
  const km = haversineKm(a, b);
  if (km < 0.05) return 0;
  return Math.round(((km * 1.35) / 40) * 60 + 3);
}

export function estimateMatrix(points: LatLng[]): TravelMatrix {
  return points.map((a) => points.map((b) => estimateDriveMin(a, b)));
}

/* ------------------------------- service areas ------------------------------- */

export interface ServiceZone {
  id: string;
  name: string;
  /** 0 = Sunday … 6 = Saturday. Empty = every day. */
  weekdays: number[];
  zips: string[];
  center?: LatLng | null;
  radiusKm?: number | null;
  staffId?: string | null;
}

export function zoneContains(z: ServiceZone, p: { zip?: string | null; point?: LatLng | null }) {
  const zip = p.zip?.trim().slice(0, 5);
  if (zip && z.zips.includes(zip)) return true;
  if (p.point && z.center && z.radiusKm) return haversineKm(p.point, z.center) <= z.radiusKm;
  return false;
}

/** Zones covering this address. `null` from zonesFor means the business draws no zones (it serves everywhere). */
export function zonesFor(zones: ServiceZone[], p: { zip?: string | null; point?: LatLng | null }) {
  if (!zones.length) return null;
  return zones.filter((z) => zoneContains(z, p));
}

/** Weekdays the business visits this address. All days when there are no zones. */
export function serviceDays(zones: ServiceZone[], p: { zip?: string | null; point?: LatLng | null }) {
  const hit = zonesFor(zones, p);
  if (hit === null) return [0, 1, 2, 3, 4, 5, 6];
  const days = new Set<number>();
  for (const z of hit) for (const d of z.weekdays.length ? z.weekdays : [0, 1, 2, 3, 4, 5, 6]) days.add(d);
  return [...days].sort();
}

/* --------------------------------- route order --------------------------------- */

/** Total minutes for visiting `order` (indexes into the matrix) starting at `start`, optionally returning to `end`. */
export function routeCost(m: TravelMatrix, start: number, order: number[], end?: number) {
  let t = 0;
  let at = start;
  for (const i of order) { t += m[at]![i]!; at = i; }
  if (end !== undefined) t += m[at]![end]!;
  return t;
}

/**
 * Best visiting order for stops with no fixed time (scoop visits).
 * Nearest neighbour, then 2-opt until nothing improves. Matrix index `start`
 * is the van's base; `end` (often the same base) is where the day finishes.
 */
export function optimizeOrder(m: TravelMatrix, start: number, stops: number[], end?: number): number[] {
  if (stops.length <= 2) {
    if (stops.length < 2) return [...stops];
    const [a, b] = stops as [number, number];
    return routeCost(m, start, [a, b], end) <= routeCost(m, start, [b, a], end) ? [a, b] : [b, a];
  }
  const left = new Set(stops);
  const order: number[] = [];
  let at = start;
  while (left.size) {
    let best = -1;
    for (const i of left) if (best < 0 || m[at]![i]! < m[at]![best]!) best = i;
    order.push(best);
    left.delete(best);
    at = best;
  }
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 0; i < order.length - 1; i++) {
      for (let k = i + 1; k < order.length; k++) {
        const next = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
        if (routeCost(m, start, next, end) < routeCost(m, start, order, end)) {
          order.splice(0, order.length, ...next);
          improved = true;
        }
      }
    }
  }
  return order;
}

export interface TimedStop {
  /** Matrix index. */
  at: number;
  serviceMin: number;
  /** Fixed appointment start, minutes after local midnight. Omit for "any time today". */
  fixedStartMin?: number | null;
}

export interface StopPlan { driveMin: number; arriveMin: number; startMin: number; departMin: number; waitMin: number; late: boolean }

/**
 * Walks a route in order from `startMin` and works out drive time, arrival, wait and departure for each stop.
 * Fixed-time stops wait for their start; a stop is `late` when the van can't get there in time.
 */
export function planDay(m: TravelMatrix, start: number, startMin: number, stops: TimedStop[], end?: number) {
  let clock = startMin;
  let at = start;
  let driveTotal = 0;
  const plan: StopPlan[] = stops.map((s) => {
    const driveMin = m[at]![s.at]!;
    const arriveMin = clock + driveMin;
    const startAt = s.fixedStartMin != null ? Math.max(arriveMin, s.fixedStartMin) : arriveMin;
    const late = s.fixedStartMin != null && arriveMin > s.fixedStartMin;
    driveTotal += driveMin;
    clock = startAt + s.serviceMin;
    at = s.at;
    return { driveMin, arriveMin, startMin: startAt, departMin: clock, waitMin: startAt - arriveMin, late };
  });
  const homeMin = end !== undefined ? m[at]![end]! : 0;
  return { stops: plan, driveMin: driveTotal + homeMin, finishMin: clock + homeMin };
}

/* ------------------------------ travel-aware slots ------------------------------ */

export interface DayStop { start: number; end: number; point: LatLng | null } // epoch ms

export interface TravelSlot extends Slot {
  /** Extra driving this visit adds to the groomer's day. Lower = fits the route better. */
  addedDriveMin: number;
  /** One of the three best-fitting times that day. */
  efficient: boolean;
}

/**
 * Keeps only slots a mobile groomer can actually drive to: the previous visit's end plus the drive
 * must be before the slot, and the slot's end plus the drive must be before the next visit.
 * Each staff member's day starts at `bases[staffId]`. Visits with no coordinates are treated as 0 minutes away.
 */
export function travelAwareSlots(
  slots: Slot[],
  dest: LatLng,
  days: Record<string, DayStop[]>,
  bases: Record<string, LatLng | null>,
  drive: (a: LatLng, b: LatLng) => number = estimateDriveMin,
): TravelSlot[] {
  const d = (a: LatLng | null, b: LatLng | null) => (a && b ? drive(a, b) : 0);
  const out: TravelSlot[] = [];
  for (const slot of slots) {
    const s = Date.parse(slot.start);
    const e = Date.parse(slot.end);
    let bestId = "";
    let best = Infinity;
    const ok: string[] = [];
    for (const id of slot.staffIds) {
      const stops = (days[id] ?? []).slice().sort((x, y) => x.start - y.start);
      const prev = [...stops].reverse().find((x) => x.end <= s);
      const next = stops.find((x) => x.start >= e);
      const from = prev ? prev.point : bases[id] ?? null;
      const inMin = d(from, dest);
      const outMin = next ? d(dest, next.point) : 0;
      if (prev && prev.end + inMin * 60_000 > s) continue;
      if (next && e + outMin * 60_000 > next.start) continue;
      const added = inMin + outMin - (next ? d(from, next.point) : 0);
      ok.push(id);
      if (added < best) { best = added; bestId = id; }
    }
    if (ok.length) out.push({ ...slot, staffIds: ok, suggestedStaffId: bestId, addedDriveMin: Math.max(0, best), efficient: false });
  }
  [...out].sort((a, b) => a.addedDriveMin - b.addedDriveMin).slice(0, 3).forEach((x) => (x.efficient = true));
  return out;
}

/* ---------------------------------- recurrence ---------------------------------- */

export type Frequency = "once" | "weekly" | "biweekly" | "twice_weekly" | "every_4_weeks" | "monthly";
export const FREQUENCIES: Frequency[] = ["once", "weekly", "biweekly", "twice_weekly", "every_4_weeks", "monthly"];
export const VISITS_PER_MONTH: Record<Frequency, number> = { once: 1, weekly: 4.33, biweekly: 2.17, twice_weekly: 8.67, every_4_weeks: 1.08, monthly: 1 };

export interface Recurrence { frequency: Frequency; weekdays: number[]; startDate: string; endDate?: string | null }

/** Visit dates in [from, to] (inclusive) for a plan. Weekly-style plans anchor to the week of `startDate`. */
export function occurrences(r: Recurrence, from: string, to: string): string[] {
  const out: string[] = [];
  const lo = from > r.startDate ? from : r.startDate;
  const hi = r.endDate && r.endDate < to ? r.endDate : to;
  if (lo > hi) return out;
  if (r.frequency === "once") return r.startDate >= lo && r.startDate <= hi ? [r.startDate] : [];
  if (r.frequency === "monthly") {
    const dom = Number(r.startDate.slice(8, 10));
    let [y, mo] = [Number(r.startDate.slice(0, 4)), Number(r.startDate.slice(5, 7))];
    for (let i = 0; i < 400; i++) {
      const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const d = `${y}-${String(mo).padStart(2, "0")}-${String(Math.min(dom, last)).padStart(2, "0")}`;
      if (d > hi) break;
      if (d >= lo) out.push(d);
      mo++; if (mo > 12) { mo = 1; y++; }
    }
    return out;
  }
  const every = r.frequency === "biweekly" ? 14 : r.frequency === "every_4_weeks" ? 28 : 7;
  const days = r.weekdays.length ? r.weekdays : [weekdayOf(r.startDate)];
  const weekStart = addDaysIso(r.startDate, -weekdayOf(r.startDate)); // Sunday of the first week
  for (let d = lo; d <= hi; d = addDaysIso(d, 1)) {
    if (!days.includes(weekdayOf(d)) || d < r.startDate) continue;
    if (Math.floor(daysBetween(weekStart, d) / 7) % (every / 7) === 0) out.push(d);
  }
  return out;
}

/** First date on or after `from` that falls on one of `weekdays`. */
export function nextServiceDate(from: string, weekdays: number[]) {
  for (let i = 0; i < 14; i++) { const d = addDaysIso(from, i); if (!weekdays.length || weekdays.includes(weekdayOf(d))) return d; }
  return from;
}

/* ------------------------------- scoop pricing ------------------------------- */

/**
 * Pooper scooper services price per visit by number of dogs, stored in the service's size tiers:
 * small = 1 dog, medium = 2, large = 3, giant = 4. Each dog past 4 adds the 3→4 difference.
 */
export const DOG_TIERS = ["small", "medium", "large", "giant"] as const;
export function scoopVisitPrice(price: Record<(typeof DOG_TIERS)[number], number>, dogs: number) {
  const n = Math.max(1, Math.floor(dogs));
  if (n <= 4) return price[DOG_TIERS[n - 1]!];
  return price.giant + (n - 4) * Math.max(0, price.giant - price.large);
}
