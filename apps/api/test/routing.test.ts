import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshApp } from "./helpers.ts";

// Monday 30 Nov 2026, 9:00 in Austin.
const NOW = new Date("2026-11-30T15:00:00Z");
const TUE = "2026-12-01";
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, tech: string, customer: string;
let biz: any, B: string, svc: Record<string, any>, ownerStaff: string, techStaff: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await freshApp(NOW);
  owner = await t.signIn("owner@scoop.test");
  tech = await t.signIn("tech@scoop.test");
  customer = await t.signIn("yard@home.test");
});
afterAll(async () => {
  await t.db.pool.end();
});

describe("pooper scooper setup", () => {
  it("signs up a scooper with a yard-service catalog, a truck and a route base", async () => {
    const r = await t.call("POST", "/businesses", { name: "Scoop Troop", kind: "scooper", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, owner);
    expect(r.status).toBe(201);
    biz = r.json.business;
    B = `/businesses/${biz.id}`;
    expect(biz).toMatchObject({ kind: "scooper", careTypes: ["scoop"], lat: 30.265, postalCode: "78701" });
    const list = (await t.call("GET", `${B}/services`, undefined, owner)).json.services;
    svc = Object.fromEntries(list.map((s: any) => [s.name, s]));
    expect(Object.keys(svc)).toEqual(expect.arrayContaining(["Weekly yard cleanup", "Every other week", "Twice a week", "One-time cleanup"]));
    expect(svc["Weekly yard cleanup"]).toMatchObject({ careType: "scoop", frequency: "weekly" });
    const team = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff;
    expect(team[0]).toMatchObject({ vehicle: "Truck 1", baseLat: 30.265 });
    ownerStaff = team[0].id;
  });

  it("adds a second tech with their own base, invited to the team", async () => {
    const s = await t.call("POST", `${B}/staff`, { name: "Rae", title: "Tech", vehicle: "Truck 2", baseAddress: "9 North Rd, Austin", hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: 480, end: 960 })) }, owner);
    expect(s.json.staff).toMatchObject({ baseLat: 30.4 });
    techStaff = s.json.staff.id;
    await t.call("POST", `${B}/invites`, { email: "tech@scoop.test", role: "staff", staffId: techStaff }, owner);
    expect((await t.call("GET", "/me", undefined, tech)).json.businesses[0].role).toBe("staff");
  });

  it("draws service areas by radius and by ZIP, each on its own day", async () => {
    const central = await t.call("POST", `${B}/zones`, { name: "Central", weekdays: [2], centerAddress: "100 Congress Ave, Austin", radiusKm: 8, staffId: ownerStaff }, owner);
    expect(central.status).toBe(201);
    expect(central.json.zone).toMatchObject({ centerLat: 30.265, radiusKm: 8 });
    const north = await t.call("POST", `${B}/zones`, { name: "North", weekdays: [4], zips: ["78758"], staffId: techStaff }, owner);
    expect(north.status).toBe(201);
    expect((await t.call("POST", `${B}/zones`, { name: "Empty" }, owner)).status).toBe(400);
    expect((await t.call("POST", `${B}/zones`, { name: "Nope", zips: ["123"] }, tech)).status).toBe(403);

    const cov = (q: string) => t.call("GET", `/public/businesses/${biz.slug}/coverage?${q}`);
    expect((await cov("address=1%20East%20St%2C%20Austin")).json).toMatchObject({ served: true, weekdays: [2] });
    expect((await cov("address=9%20North%20Rd%2C%20Austin")).json).toMatchObject({ served: true, weekdays: [4] });
    expect((await cov("zip=10001")).json).toMatchObject({ served: false, weekdays: [] });
    // No geocoder hit, but the ZIP at the end of the address is enough for ZIP-based areas.
    expect((await cov("address=77%20Unknown%20Ln%2C%20Austin%20TX%2078758")).json).toMatchObject({ served: true, weekdays: [4], located: false });
  });
});

describe("recurring yard plans", () => {
  it("creates a weekly plan priced by dog count and generates its visits on the area's day", async () => {
    for (const [name, address] of [["East", "1 East St, Austin"], ["West", "5 West Way, Austin"], ["Downtown", "100 Congress Ave, Austin"]] as const) {
      const c = await t.call("POST", `${B}/clients`, { firstName: name, phone: `+1512555${name.length}00${name.length}`, address, gateCode: "1234#", accessNotes: "Side gate. Dogs inside." }, owner);
      expect(c.json.client.lat).not.toBeNull();
      ids[name] = c.json.client.id;
    }
    const p = await t.call("POST", `${B}/plans`, { clientId: ids.East, serviceId: svc["Weekly yard cleanup"].id, dogCount: 2 }, owner);
    expect(p.status).toBe(201);
    expect(p.json.plan).toMatchObject({ frequency: "weekly", weekdays: [2], startDate: TUE, pricePerVisit: 2100, staffId: ownerStaff });
    ids.plan = p.json.plan.id;
    const cal = (await t.call("GET", `${B}/calendar?date=${TUE}&days=14`, undefined, owner)).json.appointments.filter((a: any) => a.clientId === ids.East);
    expect(cal.map((a: any) => a.checkIn)).toEqual(["2026-12-01", "2026-12-08"]);
    expect(cal[0]).toMatchObject({ careType: "scoop", subtotal: 2100, petCount: 2, pets: [], status: "confirmed" });
    expect(cal[0].items[0].name).toBe("Weekly yard cleanup · 2 dogs");

    for (const name of ["West", "Downtown"]) {
      expect((await t.call("POST", `${B}/plans`, { clientId: ids[name], serviceId: svc["Weekly yard cleanup"].id, dogCount: 1 }, owner)).status).toBe(201);
    }
    // Wrong day for the area.
    expect((await t.call("POST", `${B}/plans`, { clientId: ids.East, serviceId: svc["Weekly yard cleanup"].id, dogCount: 1, weekdays: [5] }, owner)).json.code).toBe("not_service_day");
  });

  it("tops up visits further out when someone looks ahead", async () => {
    const cal = (await t.call("GET", `${B}/calendar?date=2027-02-02&days=1`, undefined, owner)).json.appointments;
    expect(cal.filter((a: any) => a.careType === "scoop").length).toBe(3);
  });

  it("lets a customer sign up online for yard service and manage the plan", async () => {
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/plans`, { serviceId: svc["Twice a week"].id, dogCount: 3, address: "9 North Rd, Austin", gateCode: "4321", accessNotes: "Big dog, friendly" , phone: "+15125550999" }, customer);
    expect(r.status).toBe(201);
    expect(r.json.plan).toMatchObject({ weekdays: [4], pricePerVisit: 1900, staffId: techStaff, source: "booking_link" });
    expect(r.json.firstVisit).toBe("2026-12-03");
    expect((await t.call("POST", `/public/me/businesses/${biz.slug}/plans`, { serviceId: svc["Weekly yard cleanup"].id, dogCount: 1, address: "Somewhere 10001", zip: "10001" }, customer)).json.code).toBe("outside_area");
    const mine = (await t.call("GET", "/public/me/plans", undefined, customer)).json.plans;
    expect(mine).toHaveLength(1);
    ids.custPlan = mine[0].id;
  });

  it("pausing removes upcoming visits; resuming brings them back", async () => {
    const before = (await t.call("GET", `${B}/calendar?date=2026-12-01&days=21`, undefined, owner)).json.appointments.filter((a: any) => a.planId === ids.custPlan).length;
    expect(before).toBe(3);
    expect((await t.call("PATCH", `/public/me/plans/${ids.custPlan}`, { status: "paused" }, customer)).json.plan.status).toBe("paused");
    const paused = (await t.call("GET", `${B}/calendar?date=2026-12-01&days=21`, undefined, owner)).json.appointments.filter((a: any) => a.planId === ids.custPlan);
    expect(paused).toHaveLength(0);
    await t.call("PATCH", `/public/me/plans/${ids.custPlan}`, { status: "active" }, customer);
    const back = (await t.call("GET", `${B}/calendar?date=2026-12-01&days=21`, undefined, owner)).json.appointments.filter((a: any) => a.planId === ids.custPlan);
    expect(back.map((a: any) => a.checkIn)).toEqual(["2026-12-03", "2026-12-10", "2026-12-17"]);
  });
});

describe("daily routes", () => {
  it("builds the day's route with drive times, then optimizes the order", async () => {
    const day = (await t.call("GET", `${B}/routes?date=${TUE}`, undefined, owner)).json;
    expect(day.maps).toBe("estimated");
    const route = day.routes.find((r: any) => r.staff.id === ownerStaff);
    expect(route.stops).toHaveLength(3);
    expect(route.base).toMatchObject({ lat: 30.265 });
    expect(route.stops[0]).toMatchObject({ careType: "scoop", client: { gateCode: "1234#", accessNotes: "Side gate. Dogs inside." } });
    expect(route.totals.driveMin).toBeGreaterThan(0);

    const opt = await t.call("POST", `${B}/routes/optimize`, { date: TUE, staffId: ownerStaff }, owner);
    expect(opt.status).toBe(200);
    expect(opt.json.after).toBeLessThanOrEqual(opt.json.before);
    const after = (await t.call("GET", `${B}/routes?date=${TUE}`, undefined, owner)).json.routes.find((r: any) => r.staff.id === ownerStaff);
    // From downtown: the stop at the base itself first, then east and west aren't visited in a zig-zag.
    expect(after.stops[0].client.name).toBe("Downtown");
    expect(after.stops.map((s: any) => s.routeOrder)).toEqual([1, 2, 3]);
    expect(new Date(after.stops[1].arrive).getTime()).toBeGreaterThan(new Date(after.stops[0].depart).getTime());
  });

  it("shows a tech only their own route and visits", async () => {
    const mine = (await t.call("GET", `${B}/routes?date=2026-12-03`, undefined, tech)).json;
    expect(mine.routes.map((r: any) => r.staff.id)).toEqual([techStaff]);
    expect((await t.call("GET", `${B}/routes?date=${TUE}`, undefined, tech)).json.routes).toEqual([]);
    expect((await t.call("POST", `${B}/routes/optimize`, { date: TUE, staffId: ownerStaff }, tech)).status).toBe(403);
  });
});

describe("in the field", () => {
  it("texts 'on my way' with an ETA, finishes with a proof photo, and skips with a reason", async () => {
    t.setNow(new Date("2026-12-01T15:00:00Z")); // Tue 9:00 local
    const stops = (await t.call("GET", `${B}/routes?date=${TUE}`, undefined, owner)).json.routes[0].stops;
    const [first, second, third] = stops;
    const omw = await t.call("POST", `${B}/appointments/${first.id}/on-my-way`, {}, owner);
    expect(omw.status).toBe(200);
    expect(omw.json.sentVia).toBe("sms");
    expect(t.sent.at(-1)).toMatch(/sms\|Hi Downtown, \w+ from Scoop Troop is on the way for your yard\./);
    expect((await t.call("POST", `${B}/appointments/${second.id}/on-my-way`, { lat: 30.265, lng: -97.744 }, owner)).json.minutes).toBeGreaterThan(0);

    const photo = "https://api.test/files/b/x/report_card/2026-12/abc.jpg";
    const done = await t.call("POST", `${B}/appointments/${first.id}/complete`, { proofPhotoUrl: photo, note: "Gate latched" }, owner);
    expect(done.json.appointment).toMatchObject({ status: "completed", proofPhotoUrl: photo });
    expect(t.sent.at(-1)).toContain("your yard is all clean and the gate is closed. Photo: " + photo);
    expect((await t.call("POST", `${B}/appointments/${first.id}/complete`, {}, owner)).status).toBe(409);

    const skip = await t.call("POST", `${B}/appointments/${third.id}/skip`, { reason: "gate was locked" }, owner);
    expect(skip.json.appointment.status).toBe("skipped");
    expect(t.sent.at(-1)).toContain("couldn't do today's visit (gate was locked)");
    const left = (await t.call("GET", `${B}/routes?date=${TUE}`, undefined, owner)).json.routes[0].stops;
    expect(left.map((s: any) => s.id)).not.toContain(third.id);
    // A tech can't act on someone else's stop.
    expect((await t.call("POST", `${B}/appointments/${second.id}/complete`, {}, tech)).status).toBe(404);
  });

  it("moves a visit to another tech and day", async () => {
    const wk2 = (await t.call("GET", `${B}/routes?date=2026-12-08`, undefined, owner)).json.routes[0].stops[0];
    const moved = await t.call("POST", `${B}/appointments/${wk2.id}/assign`, { staffId: techStaff, date: "2026-12-09" }, owner);
    expect(moved.json.appointment).toMatchObject({ staffId: techStaff, checkIn: "2026-12-09" });
  });
});

describe("mobile grooming", () => {
  let G: string, gslug: string, groomer: string, fullGroom: string;
  it("only offers days the van covers the address and times it can drive to", async () => {
    t.setNow(NOW);
    const g = await t.signIn("van@groom.test");
    const r = await t.call("POST", "/businesses", { name: "Van Go Grooming", kind: "mobile", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, g);
    G = `/businesses/${r.json.business.id}`;
    gslug = r.json.business.slug;
    const team = (await t.call("GET", `${G}/team`, undefined, g)).json.staff;
    groomer = team[0].id;
    expect(team[0]).toMatchObject({ vehicle: "Van 1", baseLat: 30.265 });
    fullGroom = (await t.call("GET", `${G}/services`, undefined, g)).json.services.find((s: any) => s.name === "Full groom").id;
    await t.call("POST", `${G}/zones`, { name: "Austin", weekdays: [2, 3], centerAddress: "100 Congress Ave, Austin", radiusKm: 25 }, g);

    // An existing 9:00 visit up north on Tuesday.
    const north = (await t.call("POST", `${G}/clients`, { firstName: "Nora", address: "9 North Rd, Austin" }, g)).json.client;
    const pet = (await t.call("POST", `${G}/clients/${north.id}/pets`, { name: "Biscuit", weightLb: 15 }, g)).json.pet;
    const b9 = await t.call("POST", `${G}/appointments`, { careType: "grooming", clientId: north.id, petIds: [pet.id], serviceIds: [fullGroom], start: "2026-12-01T15:00:00Z", staffId: groomer }, g);
    expect(b9.status).toBe(201);

    const q = (date: string, address: string) => t.call("GET", `/public/businesses/${gslug}/availability?careType=grooming&date=${date}&serviceIds=${fullGroom}&sizes=small&address=${encodeURIComponent(address)}`);
    expect((await q("2026-12-03", "5 West Way, Austin")).json).toMatchObject({ slots: [], reason: "not_service_day", serviceDays: [2, 3] });
    const tue = (await q(TUE, "5 West Way, Austin")).json;
    // The 9:00 small groom (75 min + 15 min clean-up) holds the van until 10:30. The drive from the north
    // visit out west takes ~42 min, so nothing before 11:12 can be offered → 11:15 is the first slot.
    expect(tue.slots[0].minutes).toBe(11 * 60 + 15);
    expect(tue.slots.some((s: any) => s.efficient)).toBe(true);
    // A booking without an address is refused for a van-only business.
    const cust = await t.signIn("dog@owner.test");
    const noAddr = await t.call("POST", `/public/me/businesses/${gslug}/bookings`, { careType: "grooming", serviceIds: [fullGroom], newPets: [{ name: "Rex", weightLb: 12 }], start: tue.slots[0].start }, cust);
    expect(noAddr.json.code).toBe("no_address");
    const ok = await t.call("POST", `/public/me/businesses/${gslug}/bookings`, { careType: "grooming", serviceIds: [fullGroom], newPets: [{ name: "Rex", weightLb: 12 }], start: tue.slots[0].start, address: "5 West Way, Austin", gateCode: "99" }, cust);
    expect(ok.status).toBe(201);
    const route = (await t.call("GET", `${G}/routes?date=${TUE}`, undefined, g)).json.routes[0];
    expect(route.stops.map((s: any) => s.client.name)).toEqual(["Nora", expect.any(String)]);
    expect(route.stops.every((s: any) => !s.late)).toBe(true);
  });
});
