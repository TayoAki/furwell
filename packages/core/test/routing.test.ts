import { describe, expect, it } from "vitest";
import {
  estimateDriveMin, estimateMatrix, haversineKm, nextServiceDate, occurrences, optimizeOrder, planDay, routeCost,
  scoopVisitPrice, serviceDays, travelAwareSlots, zonesFor, type Slot,
} from "../src/index.ts";

const base = { lat: 30.2672, lng: -97.7431 }; // downtown Austin
const east = { lat: 30.2672, lng: -97.70 };
const far = { lat: 30.40, lng: -97.74 };

describe("geo", () => {
  it("measures distance and estimates drive time", () => {
    expect(haversineKm(base, east)).toBeCloseTo(4.15, 1);
    expect(estimateDriveMin(base, base)).toBe(0);
    expect(estimateDriveMin(base, east)).toBe(Math.round(((haversineKm(base, east) * 1.35) / 40) * 60 + 3));
  });

  it("finds service days by zip or radius, and serves everywhere with no zones", () => {
    const zones = [
      { id: "n", name: "North", weekdays: [1, 3], zips: ["78758"] },
      { id: "c", name: "Central", weekdays: [2], zips: [], center: base, radiusKm: 5 },
    ];
    expect(serviceDays(zones, { zip: "78758-1234" })).toEqual([1, 3]);
    expect(serviceDays(zones, { point: east })).toEqual([2]);
    expect(zonesFor(zones, { point: far, zip: "78701" })).toEqual([]);
    expect(serviceDays([], { zip: "00000" })).toHaveLength(7);
  });
});

describe("route order", () => {
  it("never does worse than the order given, and fixes an obvious zig-zag", () => {
    // base, then points along a line at km 1..5 but listed out of order
    const pts = [base, ...[5, 1, 4, 2, 3].map((k) => ({ lat: base.lat, lng: base.lng + k * 0.0104 }))];
    const m = estimateMatrix(pts);
    const given = [1, 2, 3, 4, 5];
    const best = optimizeOrder(m, 0, given, 0);
    expect(routeCost(m, 0, best, 0)).toBeLessThanOrEqual(routeCost(m, 0, given, 0));
    const kms = best.map((i) => [5, 1, 4, 2, 3][i - 1]);
    expect([kms, [...kms].reverse()]).toContainEqual([1, 2, 3, 4, 5]);
  });

  it("plans arrival, waiting and lateness for fixed-time stops", () => {
    const m = [[0, 20, 30], [20, 0, 15], [30, 15, 0]];
    const p = planDay(m, 0, 8 * 60, [{ at: 1, serviceMin: 60, fixedStartMin: 9 * 60 }, { at: 2, serviceMin: 30, fixedStartMin: 10 * 60 }], 0);
    expect(p.stops[0]).toMatchObject({ arriveMin: 500, startMin: 540, waitMin: 40, late: false, departMin: 600 });
    expect(p.stops[1]).toMatchObject({ arriveMin: 615, late: true, startMin: 615 });
    expect(p.driveMin).toBe(20 + 15 + 30);
  });
});

describe("travel-aware slots", () => {
  const at = (h: number, m = 0) => Date.UTC(2026, 11, 2, h, m);
  const slot = (h: number, m = 0, len = 60): Slot => ({ start: new Date(at(h, m)).toISOString(), end: new Date(at(h, m) + len * 60_000).toISOString(), minutes: h * 60 + m, staffIds: ["a"], suggestedStaffId: "a" });

  it("drops slots the groomer can't drive to in time and flags the best fits", () => {
    const drive = estimateDriveMin(base, far); // ~24 min
    const days = { a: [{ start: at(9), end: at(10), point: base }] };
    const out = travelAwareSlots([slot(10), slot(10, 30), slot(10, 45), slot(13)], far, days, { a: base });
    expect(drive).toBe(33);
    expect(out.map((s) => s.minutes)).toEqual([645, 780]);
    expect(out.every((s) => s.efficient)).toBe(true);
  });

  it("checks the drive to the next visit too", () => {
    const days = { a: [{ start: at(12), end: at(13), point: far }] };
    expect(travelAwareSlots([slot(11), slot(10, 30), slot(10)], base, days, { a: base }).map((s) => s.minutes)).toEqual([600]);
  });
});

describe("recurrence", () => {
  it("weekly, biweekly and twice-weekly anchor to the start week", () => {
    expect(occurrences({ frequency: "weekly", weekdays: [3], startDate: "2026-12-02" }, "2026-12-01", "2026-12-31")).toEqual(["2026-12-02", "2026-12-09", "2026-12-16", "2026-12-23", "2026-12-30"]);
    expect(occurrences({ frequency: "biweekly", weekdays: [3], startDate: "2026-12-02" }, "2026-12-10", "2027-01-10")).toEqual(["2026-12-16", "2026-12-30"]);
    expect(occurrences({ frequency: "twice_weekly", weekdays: [1, 4], startDate: "2026-12-03" }, "2026-12-01", "2026-12-10")).toEqual(["2026-12-03", "2026-12-07", "2026-12-10"]);
    expect(occurrences({ frequency: "once", weekdays: [], startDate: "2026-12-05" }, "2026-12-01", "2026-12-31")).toEqual(["2026-12-05"]);
  });

  it("monthly clamps to short months and respects the end date", () => {
    expect(occurrences({ frequency: "monthly", weekdays: [], startDate: "2027-01-31" }, "2027-01-01", "2027-04-30")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(occurrences({ frequency: "weekly", weekdays: [3], startDate: "2026-12-02", endDate: "2026-12-10" }, "2026-12-01", "2026-12-31")).toEqual(["2026-12-02", "2026-12-09"]);
  });

  it("finds the next service day", () => {
    expect(nextServiceDate("2026-12-01", [4])).toBe("2026-12-03"); // Tue → Thu
  });
});

describe("scoop pricing", () => {
  it("prices by dog count with extra dogs past four", () => {
    const p = { small: 1500, medium: 1800, large: 2100, giant: 2400 };
    expect([1, 2, 3, 4, 6].map((n) => scoopVisitPrice(p, n))).toEqual([1500, 1800, 2100, 2400, 3000]);
  });
});
