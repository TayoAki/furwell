import { weekdayOf, zonedParts, zonedToUtc } from "./time.ts";

/** A working window on a weekday, in local minutes. Several windows per day = breaks between them. */
export interface WorkWindow {
  weekday: number; // 0 = Sunday
  start: number; // minutes from midnight
  end: number;
}

export interface Interval {
  start: string; // ISO UTC
  end: string;
}

export interface StaffAvailabilityInput {
  id: string;
  hours: WorkWindow[];
  /** Approved time off, plus dated overrides ("closed this Saturday"). */
  timeOff: Interval[];
  /** Existing appointments for this staff member (including their buffers). */
  busy: Interval[];
  /** Optional per-date overrides: replaces weekly hours on that date. Empty array = day off. */
  dateOverrides?: Record<string, { start: number; end: number }[]>;
}

export interface SlotQuery {
  date: string; // YYYY-MM-DD in the business timezone
  tz: string;
  durationMin: number;
  /** Clean-up / turnaround time held after each appointment. */
  bufferAfterMin?: number;
  staff: StaffAvailabilityInput[];
  /** Restrict to one staff member, or null for "anyone eligible". */
  staffId?: string | null;
  step?: number; // slot granularity, default 15
  now?: Date;
  /** Customers can't book closer than this to the start. */
  minLeadMin?: number;
  /** Customers can't book further out than this. */
  maxAdvanceDays?: number;
}

export interface Slot {
  start: string; // ISO UTC
  end: string; // ISO UTC (service end, excluding buffer)
  minutes: number; // local start minutes, for display
  staffIds: string[]; // everyone free for this slot
  suggestedStaffId: string; // least-loaded of them that day
}

const overlaps = (aS: number, aE: number, bS: number, bE: number) => aS < bE && bS < aE;

/** Working windows for one staff member on one local date. */
export function windowsOn(staff: StaffAvailabilityInput, date: string) {
  const o = staff.dateOverrides?.[date];
  if (o) return o;
  const wd = weekdayOf(date);
  return staff.hours.filter((h) => h.weekday === wd).map(({ start, end }) => ({ start, end }));
}

export function availableSlots(q: SlotQuery): Slot[] {
  const step = q.step ?? 15;
  const now = (q.now ?? new Date()).getTime();
  const lead = (q.minLeadMin ?? 0) * 60_000;
  const buffer = q.bufferAfterMin ?? 0;
  if (q.durationMin <= 0) return [];
  if (q.maxAdvanceDays !== undefined) {
    const limit = now + q.maxAdvanceDays * 86_400_000;
    if (zonedToUtc(q.date, 0, q.tz).getTime() > limit) return [];
  }
  const staff = q.staffId ? q.staff.filter((s) => s.id === q.staffId) : q.staff;
  const dayStart = zonedToUtc(q.date, 0, q.tz).getTime();
  const dayEnd = dayStart + 36 * 3_600_000; // generous: covers DST-long days

  const byMinute = new Map<number, string[]>();
  const load = new Map<string, number>();

  for (const s of staff) {
    const blocks = [...s.busy, ...s.timeOff]
      .map((b) => ({ s: Date.parse(b.start), e: Date.parse(b.end) }))
      .filter((b) => b.e > dayStart && b.s < dayEnd);
    load.set(s.id, blocks.length);
    for (const w of windowsOn(s, q.date)) {
      for (let m = w.start; m + q.durationMin <= w.end; m += step) {
        const start = zonedToUtc(q.date, m, q.tz).getTime();
        const end = start + q.durationMin * 60_000;
        const held = end + buffer * 60_000;
        if (start < now + lead) continue;
        if (blocks.some((b) => overlaps(start, held, b.s, b.e))) continue;
        const list = byMinute.get(m) ?? [];
        list.push(s.id);
        byMinute.set(m, list);
      }
    }
  }

  return [...byMinute.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([m, ids]) => {
      const start = zonedToUtc(q.date, m, q.tz);
      const suggested = [...ids].sort((a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0) || a.localeCompare(b))[0]!;
      return {
        start: start.toISOString(),
        end: new Date(start.getTime() + q.durationMin * 60_000).toISOString(),
        minutes: m,
        staffIds: ids,
        suggestedStaffId: suggested,
      };
    });
}

/** True when `staffId` can take [start, start+duration) on that day (used to re-check at booking time). */
export function isSlotFree(q: Omit<SlotQuery, "date"> & { start: string; staffId: string }): boolean {
  const date = zonedParts(new Date(q.start), q.tz).date;
  return availableSlots({ ...q, date, step: 1, staffId: q.staffId }).some((s) => s.start === new Date(q.start).toISOString());
}

/* ------------------------------ boarding & daycare ------------------------------ */

export interface LodgingUnit {
  id: string;
  name: string;
  /** Largest pet size this unit takes. */
  maxSize: PetSize;
  /** Pets from the same household that can share. */
  capacity: number;
  active: boolean;
}

export interface Stay {
  unitId: string | null;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD (departure day, not a night)
  pets: number;
}

export type PetSize = "small" | "medium" | "large" | "giant";
export const SIZE_ORDER: PetSize[] = ["small", "medium", "large", "giant"];
export const sizeRank = (s: PetSize) => SIZE_ORDER.indexOf(s);

export function sizeForWeight(lb: number): PetSize {
  if (lb <= 20) return "small";
  if (lb <= 50) return "medium";
  if (lb <= 90) return "large";
  return "giant";
}

/** Nights overlap when one stay's check-in is before the other's check-out. Same-day turnover is allowed. */
const staysOverlap = (a: { checkIn: string; checkOut: string }, b: { checkIn: string; checkOut: string }) =>
  a.checkIn < b.checkOut && b.checkIn < a.checkOut;

/** Units free for the whole stay that fit the largest pet and the number of pets. */
export function freeUnits<U extends LodgingUnit>(units: U[], stays: Stay[], req: { checkIn: string; checkOut: string; largest: PetSize; pets: number }): U[] {
  if (req.checkOut <= req.checkIn) return [];
  return units.filter(
    (u) =>
      u.active &&
      sizeRank(u.maxSize) >= sizeRank(req.largest) &&
      u.capacity >= req.pets &&
      !stays.some((s) => s.unitId === u.id && staysOverlap(s, req)),
  );
}

/** Daycare spots left on a date, given a daily capacity and the bookings already made. */
export function daycareSpotsLeft(capacity: number, bookedPetsThatDay: number) {
  return Math.max(0, capacity - bookedPetsThatDay);
}
