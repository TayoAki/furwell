import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshApp } from "./helpers.ts";

// Monday 30 Nov 2026, 10:00 in New York.
const NOW = new Date("2026-11-30T15:00:00Z");
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, other: string, customer: string, desk: string, theoUser: string;
let biz: any, bizB: any, svc: Record<string, any>, theo: any, ownerStaffId: string, slug: string;

beforeAll(async () => {
  t = await freshApp(NOW);
});
afterAll(async () => {
  await t.db.pool.end();
});

describe("auth", () => {
  it("signs in with an email code and rejects bad codes", async () => {
    const s = await t.call("POST", "/auth/start", { email: "Owner@Salon.test" });
    expect(s.status).toBe(200);
    expect(s.json.devCode).toMatch(/^\d{6}$/);
    expect(t.sent.at(-1)).toContain("owner@salon.test|Your sign-in code");
    const bad = await t.call("POST", "/auth/verify", { email: "owner@salon.test", code: s.json.devCode === "000000" ? "111111" : "000000" });
    expect(bad.status).toBe(400);
    const ok = await t.call("POST", "/auth/verify", { email: "owner@salon.test", code: s.json.devCode });
    expect(ok.status).toBe(200);
    owner = ok.json.token;
    expect((await t.call("GET", "/me", undefined, owner)).json.user.email).toBe("owner@salon.test");
    expect((await t.call("GET", "/me")).status).toBe(401);
    expect((await t.call("GET", "/me", undefined, "nope")).status).toBe(401);
  });

  it("validates input with readable errors", async () => {
    const r = await t.call("POST", "/auth/start", { email: "not-an-email" });
    expect(r.status).toBe(400);
    expect(r.json.message).toMatch(/^email:/);
  });
});

describe("business setup", () => {
  it("creates a business with owner, location, starter catalog and kennels", async () => {
    const r = await t.call("POST", "/businesses", { name: "Fetch & Fluff", kind: "hybrid", careTypes: ["grooming", "boarding", "daycare"], timezone: "America/New_York", lodgingUnits: 2, city: "Brooklyn", lat: 40.71, lng: -73.96 }, owner);
    expect(r.status).toBe(201);
    biz = r.json.business;
    slug = biz.slug;
    expect(slug).toBe("fetch-fluff");
    const again = await t.call("POST", "/businesses", { name: "Fetch & Fluff", kind: "salon", timezone: "America/New_York" }, owner);
    expect(again.json.business.slug).toBe("fetch-fluff-2");

    const me = await t.call("GET", "/me", undefined, owner);
    expect(me.json.businesses.map((b: any) => b.role)).toEqual(["owner", "owner"]);
    ownerStaffId = me.json.businesses.find((b: any) => b.id === biz.id).staffId;
    expect(ownerStaffId).toBeTruthy();

    const s = await t.call("GET", `/businesses/${biz.id}/services`, undefined, owner);
    svc = Object.fromEntries(s.json.services.map((x: any) => [x.name, x]));
    expect(Object.keys(svc).sort()).toEqual(["Bath & brush", "Full day daycare", "Full groom", "Nail trim", "Overnight boarding"]);
    expect((await t.call("GET", `/businesses/${biz.id}/lodging`, undefined, owner)).json.units).toHaveLength(2);
  });

  it("keeps businesses isolated from each other", async () => {
    other = await t.signIn("rival@other.test");
    bizB = (await t.call("POST", "/businesses", { name: "Rival Grooming", kind: "mobile", timezone: "America/Chicago" }, other)).json.business;
    expect((await t.call("GET", `/businesses/${biz.id}`, undefined, other)).status).toBe(404);
    expect((await t.call("GET", `/businesses/${biz.id}/clients`, undefined, other)).status).toBe(404);
    expect((await t.call("PATCH", `/businesses/${biz.id}/services/${svc["Full groom"].id}`, { name: "hacked" }, other)).status).toBe(404);
    expect((await t.call("GET", `/businesses/${bizB.id}/services/`, undefined, owner)).status).toBe(404);
  });

  it("adds a groomer with hours and limits a service to them", async () => {
    const r = await t.call("POST", `/businesses/${biz.id}/staff`, { name: "Theo", hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: 600, end: 1080 })) }, owner);
    expect(r.status).toBe(201);
    theo = r.json.staff;
    const scissor = await t.call("POST", `/businesses/${biz.id}/services`, { careType: "grooming", name: "Hand scissoring", duration: { small: 105, medium: 120, large: 150, giant: 180 }, price: { small: 9000, medium: 11000, large: 14000, giant: 17000 }, staffIds: [theo.id] }, owner);
    expect(scissor.status).toBe(201);
    svc["Hand scissoring"] = scissor.json.service;
    const bad = await t.call("POST", `/businesses/${biz.id}/services`, { careType: "grooming", name: "x", price: { small: 1, medium: 1, large: 1, giant: 1 } }, owner);
    expect(bad.status).toBe(400);
    const team = await t.call("GET", `/businesses/${biz.id}/team`, undefined, owner);
    expect(team.json.staff.find((s: any) => s.id === theo.id).hours).toHaveLength(5);
  });
});

describe("roles", () => {
  it("invites front desk and staff; enforces permissions", async () => {
    expect((await t.call("POST", `/businesses/${biz.id}/invites`, { email: "desk@salon.test", role: "front_desk" }, owner)).status).toBe(201);
    expect((await t.call("POST", `/businesses/${biz.id}/invites`, { email: "theo@salon.test", role: "staff", staffId: theo.id }, owner)).status).toBe(201);
    desk = await t.signIn("desk@salon.test");
    theoUser = await t.signIn("theo@salon.test");
    const me = await t.call("GET", "/me", undefined, desk);
    expect(me.json.businesses).toEqual([expect.objectContaining({ id: biz.id, role: "front_desk" })]);
    await t.call("GET", "/me", undefined, theoUser);

    expect((await t.call("POST", `/businesses/${biz.id}/clients`, { firstName: "Walk", lastName: "In" }, desk)).status).toBe(201);
    expect((await t.call("PATCH", `/businesses/${biz.id}/services/${svc["Full groom"].id}`, { name: "x" }, desk)).status).toBe(403);
    expect((await t.call("POST", `/businesses/${biz.id}/billing/connect`, {}, desk)).status).toBe(403);
    expect((await t.call("POST", `/businesses/${biz.id}/clients`, { firstName: "Nope" }, theoUser)).status).toBe(403);
    expect((await t.call("GET", `/businesses/${biz.id}/reports/summary?from=2026-11-01&to=2030-12-31`, undefined, theoUser)).status).toBe(403);
  });
});

describe("grooming availability & booking", () => {
  let bookingStart: string;

  it("offers slots that respect hours, the lunch break, duration and buffer", async () => {
    // Tue 1 Dec: owner 9–12:30 & 13–17, Theo 10–18. Full groom medium = 90 min + 15 buffer.
    const r = await t.call("GET", `/public/businesses/${slug}/availability?careType=grooming&date=2026-12-01&serviceIds=${svc["Full groom"].id}&sizes=medium&staffId=${ownerStaffId}`);
    expect(r.status).toBe(200);
    expect(r.json.durationMin).toBe(90);
    const mins = r.json.slots.map((s: any) => s.minutes);
    expect(mins[0]).toBe(540);
    expect(mins).toContain(585); // 9:45–11:15 (+15 → 11:30) fits
    expect(mins).toContain(645); // 10:45–12:15 + 15 buffer = 12:30, exactly the start of lunch
    expect(mins).toContain(660); // 11:00–12:30: the groom ends as lunch starts (clean-up buffer may spill into a break)
    expect(mins).not.toContain(675); // 11:15–12:45: the groom itself would run into lunch
    expect(mins).toContain(780);
    // Hand scissoring is Theo-only.
    const hs = await t.call("GET", `/public/businesses/${slug}/availability?date=2026-12-01&serviceIds=${svc["Hand scissoring"].id}&sizes=small&staffId=${ownerStaffId}`);
    expect(hs.json.slots).toEqual([]);
    const any = await t.call("GET", `/public/businesses/${slug}/availability?date=2026-12-01&serviceIds=${svc["Hand scissoring"].id}&sizes=small`);
    expect(any.json.slots.every((s: any) => s.staffId === theo.id)).toBe(true);
    bookingStart = r.json.slots.find((s: any) => s.minutes === 600).start;
  });

  it("books through the marketplace with a new pet, priced by size, with the platform fee", async () => {
    customer = await t.signIn("sam@pets.test");
    const r = await t.call("POST", `/public/me/businesses/${slug}/bookings`, {
      via: "marketplace", careType: "grooming", newPets: [{ name: "Biscuit", breed: "Cavapoo", weightLb: 22 }],
      serviceIds: [svc["Full groom"].id, svc["Nail trim"].id], start: bookingStart, staffId: ownerStaffId, notes: "Nervous with clippers",
    }, customer);
    expect(r.status).toBe(201);
    expect(r.json.appointment).toMatchObject({ status: "confirmed", source: "marketplace", subtotal: 8500 + 1800, platformFee: Math.round(10300 * 0.05), staffId: ownerStaffId });
    const ends = new Date(r.json.appointment.endsAt).getTime() - new Date(bookingStart).getTime();
    expect(ends / 60000).toBe(105);
    const prof = await t.call("GET", `/public/me/businesses/${slug}/profile`, undefined, customer);
    expect(prof.json.pets[0]).toMatchObject({ name: "Biscuit", size: "medium" });
    // The slot disappears.
    const after = await t.call("GET", `/public/businesses/${slug}/availability?date=2026-12-01&serviceIds=${svc["Full groom"].id}&sizes=medium&staffId=${ownerStaffId}`);
    expect(after.json.slots.map((s: any) => s.start)).not.toContain(bookingStart);
  });

  it("rejects a double booking, even when two arrive at the same instant", async () => {
    const prof = await t.call("GET", `/public/me/businesses/${slug}/profile`, undefined, customer);
    const petId = prof.json.pets[0].id;
    const again = await t.call("POST", `/public/me/businesses/${slug}/bookings`, { careType: "grooming", petIds: [petId], serviceIds: [svc["Full groom"].id], start: bookingStart, staffId: ownerStaffId }, customer);
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("slot_taken");

    // Race: two different customers, same groomer, same free slot on Wed.
    const slots = await t.call("GET", `/public/businesses/${slug}/availability?date=2026-12-02&serviceIds=${svc["Bath & brush"].id}&sizes=small&staffId=${theo.id}`);
    const start = slots.json.slots[0].start;
    const a = await t.signIn("racer-a@pets.test");
    const b = await t.signIn("racer-b@pets.test");
    const book = (tok: string, n: string) => t.call("POST", `/public/me/businesses/${slug}/bookings`, { careType: "grooming", newPets: [{ name: n, weightLb: 10 }], serviceIds: [svc["Bath & brush"].id], start, staffId: theo.id }, tok);
    const results = await Promise.all([book(a, "A"), book(b, "B")]);
    expect(results.map((x) => x.status).sort()).toEqual([201, 409]);
  });

  it("enforces lead time and time off for online bookings, but lets staff book anything open", async () => {
    // 10:30 today is inside the 2h lead time for customers; Theo works Mondays.
    const today = await t.call("GET", `/public/businesses/${slug}/availability?date=2026-11-30&serviceIds=${svc["Bath & brush"].id}&sizes=small&staffId=${theo.id}`);
    expect(today.json.slots[0].minutes).toBeGreaterThanOrEqual(12 * 60);
    const off = await t.call("POST", `/businesses/${biz.id}/staff/${theo.id}/time-off`, { start: "2026-12-03T05:00:00Z", end: "2026-12-04T05:00:00Z", reason: "Vet appointment" }, desk);
    expect(off.status).toBe(201);
    const thu = await t.call("GET", `/public/businesses/${slug}/availability?date=2026-12-03&serviceIds=${svc["Hand scissoring"].id}&sizes=small`);
    expect(thu.json.slots).toEqual([]);
    const staffSlots = await t.call("GET", `/businesses/${biz.id}/availability?date=2026-11-30&serviceIds=${svc["Bath & brush"].id}&sizes=small&staffId=${theo.id}`, undefined, desk);
    expect(staffSlots.json.slots[0].minutes).toBe(600);
  });

  it("reschedules to a free time and refuses a taken one", async () => {
    const list = await t.call("GET", "/public/me/bookings", undefined, customer);
    const appt = list.json.bookings.find((x: any) => x.careType === "grooming");
    const free = await t.call("GET", `/public/businesses/${slug}/availability?date=2026-12-04&serviceIds=${svc["Full groom"].id},${svc["Nail trim"].id}&sizes=medium&staffId=${ownerStaffId}`);
    const moved = await t.call("POST", `/public/me/bookings/${appt.id}/reschedule`, { start: free.json.slots[2].start }, customer);
    expect(moved.status).toBe(200);
    expect(moved.json.appointment.startsAt).toBe(new Date(free.json.slots[2].start).toISOString());
    // Theo's Wed race winner holds 2026-12-02 slot; customer can't move onto Theo — they keep their groomer, so try a time the owner doesn't work (Monday).
    const monday = await t.call("POST", `/public/me/bookings/${appt.id}/reschedule`, { start: "2026-12-07T15:00:00Z" }, customer);
    expect(monday.status).toBe(409);
  });
});

describe("boarding & daycare", () => {
  it("assigns kennels, allows same-day turnover, and stops at full", async () => {
    const stay = (tok: string, name: string, checkIn: string, checkOut: string) =>
      t.call("POST", `/public/me/businesses/${slug}/bookings`, { careType: "boarding", newPets: [{ name, weightLb: 60 }], serviceIds: [svc["Overnight boarding"].id], checkIn, checkOut }, tok);
    const s1 = await stay(customer, "Juno", "2026-12-10", "2026-12-13");
    expect(s1.status).toBe(201);
    expect(s1.json.appointment.subtotal).toBe(3 * 5500);
    const c2 = await t.signIn("board2@pets.test");
    const c3 = await t.signIn("board3@pets.test");
    expect((await stay(c2, "Rex", "2026-12-11", "2026-12-12")).status).toBe(201);
    const full = await stay(c3, "Max", "2026-12-11", "2026-12-14");
    expect(full.status).toBe(409);
    expect(full.json.code).toBe("no_vacancy");
    expect((await stay(c3, "Max", "2026-12-13", "2026-12-15")).status).toBe(201); // turnover on the 13th
    const avail = await t.call("GET", `/public/businesses/${slug}/availability?careType=boarding&checkIn=2026-12-11&checkOut=2026-12-12&sizes=large`);
    expect(avail.json.available).toBe(false);
  });

  it("caps daycare per day, even under concurrent bookings", async () => {
    await t.call("PATCH", `/businesses/${biz.id}`, { settings: { daycareCapacity: 2 } }, owner);
    const users = await Promise.all(["d1", "d2", "d3"].map((n) => t.signIn(`${n}@pets.test`)));
    const res = await Promise.all(users.map((tok, i) => t.call("POST", `/public/me/businesses/${slug}/bookings`, { careType: "daycare", newPets: [{ name: `Pup${i}`, weightLb: 30 }], serviceIds: [svc["Full day daycare"].id], checkIn: "2026-12-08" }, tok)));
    expect(res.map((r) => r.status).sort()).toEqual([201, 201, 409]);
    const days = await t.call("GET", `/public/businesses/${slug}/availability?careType=daycare&date=2026-12-08`);
    expect(days.json.days[0]).toEqual({ date: "2026-12-08", spotsLeft: 0 });
  });
});

describe("payments, cancellation and the visit lifecycle", () => {
  let apptId: string;

  it("connects Stripe, takes an online payment and records it once", async () => {
    expect((await t.call("POST", `/businesses/${biz.id}/billing/connect`, {}, owner)).json.url).toContain("fake_onboarding");
    expect((await t.call("GET", `/businesses/${biz.id}/billing/status`, undefined, owner)).json.chargesEnabled).toBe(true);
    const slots = await t.call("GET", `/public/businesses/${slug}/availability?date=2026-12-01&serviceIds=${svc["Bath & brush"].id}&sizes=small&staffId=${theo.id}`);
    const r = await t.call("POST", `/public/me/businesses/${slug}/bookings`, { careType: "grooming", newPets: [{ name: "Pepper", weightLb: 12 }], serviceIds: [svc["Bath & brush"].id], start: slots.json.slots[0].start, staffId: theo.id, payOnline: true }, customer);
    expect(r.status).toBe(201);
    expect(r.json.payment).toMatchObject({ amount: 4000 });
    apptId = r.json.appointment.id;
    const pi = [...t.payments.intents.entries()].find(([, v]) => v.metadata.appointmentId === apptId)!;
    pi[1].status = "succeeded";
    const ok = await t.call("POST", `/public/me/bookings/${apptId}/payment-confirmed`, {}, customer);
    expect(ok.json.appointment).toMatchObject({ paymentStatus: "paid", amountPaid: 4000 });
    await t.call("POST", `/public/me/bookings/${apptId}/payment-confirmed`, {}, customer); // idempotent
    const detail = await t.call("GET", `/businesses/${biz.id}/appointments/${apptId}`, undefined, owner);
    expect(detail.json.payments).toHaveLength(1);
  });

  it("charges the late-cancellation fee and refunds the rest", async () => {
    t.setNow(new Date("2026-11-30T20:00:00Z")); // < 24h before Tue 10:00
    const r = await t.call("POST", `/public/me/bookings/${apptId}/cancel`, { reason: "sick" }, customer);
    expect(r.json.appointment).toMatchObject({ status: "cancelled", cancellationFee: 2000, amountPaid: 2000, paymentStatus: "partially_refunded" });
    expect((await t.call("POST", `/public/me/bookings/${apptId}/cancel`, {}, customer)).status).toBe(409);
    t.setNow(NOW);
  });

  it("runs the day: check in → in progress → completed, then a review", async () => {
    const list = await t.call("GET", "/public/me/bookings", undefined, customer);
    const groom = list.json.bookings.find((x: any) => x.careType === "grooming" && x.status === "confirmed");
    const step = (s: string, tok = desk) => t.call("POST", `/businesses/${biz.id}/appointments/${groom.id}/status`, { status: s }, tok);
    expect((await step("in_progress")).status).toBe(409); // must check in first
    expect((await step("checked_in")).status).toBe(200);
    // Theo (staff role) can't touch the owner's appointment.
    expect((await step("in_progress", theoUser)).status).toBe(404);
    expect((await step("in_progress")).status).toBe(200);
    expect((await step("completed")).status).toBe(200);
    expect((await step("checked_in")).status).toBe(409);
    expect((await t.call("POST", `/public/me/bookings/${groom.id}/review`, { rating: 5, body: "Biscuit looks amazing" }, customer)).status).toBe(201);
    expect((await t.call("POST", `/public/me/bookings/${groom.id}/review`, { rating: 1 }, customer)).status).toBe(409);
    const page = await t.call("GET", `/public/businesses/${slug}`);
    expect(page.json.business).toMatchObject({ ratingAvg: 5, ratingCount: 1 });
    expect(page.json.reviews[0].body).toBe("Biscuit looks amazing");
  });

  it("shows the day on the calendar, scoped for groomers", async () => {
    const cal = await t.call("GET", `/businesses/${biz.id}/calendar?date=2026-12-11`, undefined, desk);
    expect(cal.json.appointments.filter((a: any) => a.careType === "boarding")).toHaveLength(2);
    const wed = await t.call("GET", `/businesses/${biz.id}/calendar?date=2026-12-02`, undefined, theoUser);
    expect(wed.json.appointments.every((a: any) => a.careType !== "grooming" || a.staffId === theo.id)).toBe(true);
    expect(wed.json.appointments.some((a: any) => a.staffId === theo.id)).toBe(true);
  });
});

describe("marketplace & reports", () => {
  it("only lists businesses that opt in, sorted by distance", async () => {
    expect((await t.call("GET", "/public/businesses?lat=40.7&lng=-73.95")).json.businesses).toEqual([]);
    await t.call("PATCH", `/businesses/${biz.id}`, { listed: true }, owner);
    await t.call("PATCH", `/businesses/${bizB.id}`, { listed: true, lat: 41.88, lng: -87.63 }, other); // Chicago
    const near = await t.call("GET", "/public/businesses?lat=40.7&lng=-73.95&careType=boarding");
    expect(near.json.businesses.map((b: any) => b.slug)).toEqual([slug]);
    expect(near.json.businesses[0].distanceKm).toBeLessThan(5);
    expect((await t.call("GET", "/public/businesses?q=rival")).json.businesses.map((b: any) => b.slug)).toEqual([bizB.slug]);
  });

  it("summarizes bookings and revenue for owners", async () => {
    const r = await t.call("GET", `/businesses/${biz.id}/reports/summary?from=2026-11-01&to=2030-12-31`, undefined, owner);
    expect(r.status).toBe(200);
    const care = Object.fromEntries(r.json.byCareType.map((x: any) => [x.careType, x.n]));
    expect(care).toMatchObject({ grooming: 2, boarding: 3, daycare: 2 });
    expect(r.json.payments.collected).toBe(4000 - 2000);
    expect(r.json.newClients).toBeGreaterThanOrEqual(8);
  });
});

describe("photo uploads", () => {
  it("issues presigned uploads for staff and customers, and serves files by key", async () => {
    const up = await t.call("POST", `/businesses/${biz.id}/uploads`, { purpose: "pet_photo", contentType: "image/jpeg", size: 200_000 }, desk);
    expect(up.status).toBe(201);
    expect(up.json.fileUrl).toMatch(new RegExp(`^https://api.test/files/b/${biz.id}/pet_photo/\\d{4}-\\d{2}/[0-9a-f]{32}\\.jpg$`));
    expect((await t.call("POST", `/businesses/${biz.id}/uploads`, { purpose: "pet_photo", contentType: "image/gif", size: 10 }, desk)).status).toBe(400);
    expect((await t.call("POST", `/businesses/${biz.id}/uploads`, { purpose: "pet_photo", contentType: "image/png", size: 50_000_000 }, desk)).status).toBe(400);
    expect((await t.call("POST", `/businesses/${biz.id}/uploads`, { purpose: "pet_photo", contentType: "image/png", size: 10 }, other)).status).toBe(404);
    const mine = await t.call("POST", "/public/me/uploads", { purpose: "pet_photo", contentType: "image/png", size: 1000 }, customer);
    expect(mine.status).toBe(201);
    expect((await t.call("POST", "/public/me/uploads", { purpose: "business_photo", contentType: "image/png", size: 1000 }, customer)).status).toBe(403);
    const key = up.json.key as string;
    const res = await t.app.request(`/files/${key}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain(key);
    expect((await t.app.request("/files/../../etc/passwd")).status).toBe(404);
  });
});
