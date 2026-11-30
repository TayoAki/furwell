import { describe, expect, it } from "vitest";
import { availableSlots, cancellationFee, daycareSpotsLeft, freeUnits, isSlotFree, platformFee, quote, zonedParts, zonedToUtc, type StaffAvailabilityInput } from "../src/index.ts";

const TZ = "America/New_York";
const weekdays = (start: number, end: number) => [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start, end }));

describe("time", () => {
  it("converts wall clock to UTC across DST", () => {
    expect(zonedToUtc("2026-12-01", 9 * 60, TZ).toISOString()).toBe("2026-12-01T14:00:00.000Z"); // EST
    expect(zonedToUtc("2026-07-01", 9 * 60, TZ).toISOString()).toBe("2026-07-01T13:00:00.000Z"); // EDT
    expect(zonedParts(new Date("2026-12-01T14:00:00Z"), TZ)).toEqual({ date: "2026-12-01", minutes: 540, weekday: 2 });
  });
});

describe("grooming slots", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const maya: StaffAvailabilityInput = { id: "maya", hours: [{ weekday: 2, start: 540, end: 720 }, { weekday: 2, start: 780, end: 1020 }], timeOff: [], busy: [] };
  const theo: StaffAvailabilityInput = { id: "theo", hours: weekdays(600, 960), timeOff: [], busy: [] };

  it("respects hours, breaks and duration", () => {
    const s = availableSlots({ date: "2026-12-01", tz: TZ, durationMin: 90, staff: [maya], now, step: 30 });
    const mins = s.map((x) => x.minutes);
    expect(mins[0]).toBe(540);
    expect(mins).toContain(630); // 10:30–12:00 fits before lunch
    expect(mins).not.toContain(660); // 11:00–12:30 runs into the break
    expect(mins).toContain(780);
    expect(mins.at(-1)).toBe(930); // 15:30–17:00
  });

  it("blocks busy time plus buffer, and time off", () => {
    const busy = { ...maya, busy: [{ start: "2026-12-01T15:00:00Z", end: "2026-12-01T16:00:00Z" }] }; // 10–11 local
    const s = availableSlots({ date: "2026-12-01", tz: TZ, durationMin: 60, bufferAfterMin: 15, staff: [busy], now, step: 15 });
    const mins = s.map((x) => x.minutes);
    expect(mins).not.toContain(540 + 15); // 9:15–10:15 overlaps
    expect(mins).not.toContain(540); // 9:00–10:00 + 15 buffer overlaps 10:00
    expect(mins).toContain(660);
    const off = { ...maya, timeOff: [{ start: "2026-12-01T00:00:00Z", end: "2026-12-02T05:00:00Z" }] };
    expect(availableSlots({ date: "2026-12-01", tz: TZ, durationMin: 60, staff: [off], now })).toEqual([]);
  });

  it("merges staff and suggests the least loaded", () => {
    const busyTheo = { ...theo, busy: [{ start: "2026-12-01T20:00:00Z", end: "2026-12-01T21:00:00Z" }] };
    const s = availableSlots({ date: "2026-12-01", tz: TZ, durationMin: 60, staff: [maya, busyTheo], now, step: 60 });
    const tenAm = s.find((x) => x.minutes === 600)!;
    expect(tenAm.staffIds.sort()).toEqual(["maya", "theo"]);
    expect(tenAm.suggestedStaffId).toBe("maya");
    expect(availableSlots({ date: "2026-12-01", tz: TZ, durationMin: 60, staff: [maya, theo], staffId: "theo", now }).every((x) => x.staffIds.includes("theo"))).toBe(true);
  });

  it("honors lead time and booking window", () => {
    const soon = new Date("2026-12-01T13:30:00Z"); // 8:30 local
    const s = availableSlots({ date: "2026-12-01", tz: TZ, durationMin: 60, staff: [maya], now: soon, minLeadMin: 120 });
    expect(s[0]!.minutes).toBe(630); // first ≥ 10:30
    expect(availableSlots({ date: "2027-03-01", tz: TZ, durationMin: 60, staff: [theo], now, maxAdvanceDays: 60 })).toEqual([]);
  });

  it("re-checks a single slot", () => {
    expect(isSlotFree({ tz: TZ, durationMin: 60, staff: [maya], now, start: "2026-12-01T14:00:00Z", staffId: "maya" })).toBe(true);
    expect(isSlotFree({ tz: TZ, durationMin: 60, staff: [maya], now, start: "2026-12-01T16:30:00Z", staffId: "maya" })).toBe(false); // 11:30–12:30 into break
  });
});

describe("boarding & daycare", () => {
  const units = [
    { id: "s1", name: "Suite 1", maxSize: "small" as const, capacity: 1, active: true },
    { id: "l1", name: "Run 1", maxSize: "giant" as const, capacity: 2, active: true },
  ];
  it("finds free units by size, capacity and dates; same-day turnover ok", () => {
    const stays = [{ unitId: "l1", checkIn: "2026-12-10", checkOut: "2026-12-12", pets: 1 }];
    expect(freeUnits(units, stays, { checkIn: "2026-12-11", checkOut: "2026-12-13", largest: "large", pets: 1 })).toEqual([]);
    expect(freeUnits(units, stays, { checkIn: "2026-12-12", checkOut: "2026-12-14", largest: "large", pets: 2 }).map((u) => u.id)).toEqual(["l1"]);
    expect(freeUnits(units, stays, { checkIn: "2026-12-11", checkOut: "2026-12-13", largest: "small", pets: 1 }).map((u) => u.id)).toEqual(["s1"]);
    expect(daycareSpotsLeft(20, 19)).toBe(1);
  });
});

describe("pricing", () => {
  const services = [
    { id: "groom", name: "Full groom", careType: "grooming" as const, durationMin: { small: 75, medium: 90, large: 120, giant: 150 }, price: { small: 6500, medium: 8500, large: 11000, giant: 14000 } },
    { id: "board", name: "Overnight", careType: "boarding" as const, durationMin: { small: 0, medium: 0, large: 0, giant: 0 }, price: { small: 4500, medium: 5000, large: 5500, giant: 6500 } },
  ];
  it("quotes per pet size, nights for boarding", () => {
    const pets = [{ id: "a", name: "Biscuit", size: "medium" as const }, { id: "b", name: "Juno", size: "large" as const }];
    expect(quote(pets, [services[0]!])).toMatchObject({ subtotal: 19500, durationMin: 210 });
    expect(quote(pets, [services[1]!], { quantity: 3 }).subtotal).toBe(3 * (5000 + 5500));
    expect(platformFee(10000, { pct: 3, fixed: 50 })).toBe(350);
    expect(cancellationFee(10000, "2026-12-01T14:00:00Z", new Date("2026-12-01T00:00:00Z"), { windowHours: 24, pct: 50 })).toBe(5000);
  });
});
