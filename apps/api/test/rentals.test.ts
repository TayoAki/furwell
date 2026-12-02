import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INDUSTRIES, milesBetween } from "@furwell/core";
import { freshApp, PLACES } from "./helpers.ts";

let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, cust: string, cust2: string;
let biz: any, B: string, items: Record<string, any>;
const PARTY = "2026-12-12";

beforeAll(async () => {
  t = await freshApp(new Date("2026-12-02T15:00:00Z"));
  owner = await t.signIn("owner@bouncy.test");
  cust = await t.signIn("pat@home.test");
  cust2 = await t.signIn("sam@home.test");
});
afterAll(async () => { await t.db.pool.end(); });

describe("balloon decor", () => {
  it("is listed but not open for sign-up yet", async () => {
    const r = await t.call("POST", "/businesses", { name: "Pop Art Balloons", industry: "balloons", kind: "mobile", timezone: "America/Chicago" }, owner);
    expect(r.status).toBe(400);
    expect(r.json.code).toBe("coming_soon");
  });
});

describe("party rentals", () => {
  it("starts with a rental catalog, stock counts, a deposit and rental website copy", async () => {
    biz = (await t.call("POST", "/businesses", { name: "Bouncy Castle Co", industry: "rentals", kind: "rental", timezone: "America/Chicago", city: "Austin", address: "100 Congress Ave, Austin", lat: 30.265, lng: -97.744 }, owner)).json.business;
    B = `/businesses/${biz.id}`;
    expect(biz).toMatchObject({ industry: "rentals", kind: "rental", careTypes: ["rental"] });
    expect(biz.settings.depositPct).toBe(25);
    const svc = (await t.call("GET", `${B}/services`, undefined, owner)).json.services;
    items = Object.fromEntries(svc.map((s: any) => [s.name, s]));
    expect(svc).toHaveLength(INDUSTRIES.rentals.starter.rental!.length);
    expect(items["Castle bounce house"]).toMatchObject({ careType: "rental", stock: 2 });
    const site = (await t.call("GET", `/public/sites/${biz.slug}`)).json.site;
    expect(site.headline).toBe("Bounce houses and party rentals in Austin.");
    expect(site.focus).toBe("rental");
  });

  it("shows what's free on a date", async () => {
    const r = (await t.call("GET", `/public/businesses/${biz.slug}/rentals?from=${PARTY}`)).json;
    expect(r.items.find((i: any) => i.name === "Castle bounce house")).toMatchObject({ available: 2, price: 17500 });
    expect(r.terms).toMatchObject({ deliveryFreeMiles: 10, depositPct: 25 });
  });

  it("prices delivery by distance and refuses addresses too far away", async () => {
    const castle = [{ serviceId: items["Castle bounce house"].id, quantity: 1 }];
    const near = (await t.call("POST", `/public/businesses/${biz.slug}/rentals/quote`, { from: PARTY, to: PARTY, items: castle, address: "1 East St, Austin" })).json.quote;
    expect(near).toMatchObject({ days: 1, rental: 17500, delivery: 0, total: 17500, deposit: 4375 });
    const miles = milesBetween(PLACES["100 congress ave, austin"], PLACES["50 far rd, round rock"]);
    const far = (await t.call("POST", `/public/businesses/${biz.slug}/rentals/quote`, { from: PARTY, to: PARTY, items: castle, address: "50 Far Rd, Round Rock", waiver: true })).json.quote;
    expect(far.delivery).toBe(Math.ceil(Math.round(miles * 10) / 10 - 10) * 300);
    expect(far.waiver).toBe(1750);
    expect(far.total).toBe(17500 + far.delivery + 1750);
    const out = await t.call("POST", `/public/businesses/${biz.slug}/rentals/quote`, { from: PARTY, to: PARTY, items: castle, address: "1 Distant Ln, Waco" });
    expect(out.json.code).toBe("outside_area");
    const soon = await t.call("POST", `/public/businesses/${biz.slug}/rentals/quote`, { from: "2026-12-02", to: "2026-12-02", items: castle, address: "1 East St, Austin" });
    expect(soon.json.code).toBe("too_soon");
  });

  let first: any;
  it("books by stock: the last castle can't go to two parties", async () => {
    const book = (who: string, n: number, from = PARTY, to = from) => t.call("POST", `/public/me/businesses/${biz.slug}/rentals`, {
      from, to, items: [{ serviceId: items["Castle bounce house"].id, quantity: n }, { serviceId: items["Folding chair"].id, quantity: 30 }],
      address: "1 East St, Austin", phone: "+15125550142", details: { surface: "grass", power: "yes" }, notes: "Birthday for Mia",
    }, who);
    const r = await book(cust, 2);
    expect(r.status).toBe(201);
    first = r.json.appointment;
    expect(first).toMatchObject({ careType: "rental", checkIn: PARTY, checkOut: PARTY, subtotal: 2 * 17500 + 30 * 300, depositDue: Math.round((2 * 17500 + 30 * 300) * 0.25), details: { surface: "grass", power: "yes" } });
    const full = await book(cust2, 1);
    expect(full.status).toBe(409);
    expect(full.json.code).toBe("sold_out");
    expect((await book(cust2, 1, "2026-12-11", "2026-12-12")).json.code).toBe("sold_out");
    expect((await book(cust2, 1, "2026-12-13")).status).toBe(201);
    const left = (await t.call("GET", `/public/businesses/${biz.slug}/rentals?from=${PARTY}`)).json.items;
    expect(left.find((i: any) => i.name === "Castle bounce house").available).toBe(0);
    expect(left.find((i: any) => i.name === "Folding chair").available).toBe(120);
  });

  it("puts rentals on the calendar and the crew's run, and texts at each step", async () => {
    const cal = (await t.call("GET", `${B}/calendar?date=${PARTY}`, undefined, owner)).json.appointments;
    expect(cal.some((a: any) => a.id === first.id)).toBe(true);
    const run = (await t.call("GET", `${B}/rentals/run?date=${PARTY}`, undefined, owner)).json.stops;
    expect(run.map((s: any) => s.type)).toEqual(["delivery", "pickup"]);
    expect(run[0]).toMatchObject({ address: "1 East St, Austin", items: [{ name: "Castle bounce house", quantity: 2 }, { name: "Folding chair", quantity: 30 }] });
    const step = (s: string) => t.call("POST", `${B}/rentals/${first.id}/step`, { step: s }, owner);
    expect((await step("picked_up")).json.code).toBe("not_delivered");
    const n = t.sent.length;
    await step("on_way");
    await step("delivered");
    await step("delivered");
    const done = (await step("picked_up")).json.appointment;
    expect(done.status).toBe("completed");
    const msgs = t.sent.slice(n).filter((m) => m.startsWith("+15125550142"));
    expect(msgs).toHaveLength(3);
    expect(msgs[1]).toContain("your rental is set up");
    expect(msgs[1]).toContain("Balance due: $440.00");
  });

  it("frees stock when a rental is cancelled", async () => {
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/rentals`, { from: "2026-12-19", to: "2026-12-19", items: [{ serviceId: items["18 ft water slide"].id, quantity: 1 }], address: "1 East St, Austin" }, cust);
    const slide = async () => (await t.call("GET", `/public/businesses/${biz.slug}/rentals?from=2026-12-19`)).json.items.find((i: any) => i.name === "18 ft water slide").available;
    expect(await slide()).toBe(0);
    await t.call("POST", `${B}/appointments/${r.json.appointment.id}/cancel`, { reason: "rain" }, owner);
    expect(await slide()).toBe(1);
  });

  it("asks for a signed rental agreement when the business requires one", async () => {
    await t.call("POST", `${B}/agreements`, { title: "Rental agreement", body: "Adult supervision at all times.", requiredFor: ["rental"] }, owner);
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/rentals`, { from: "2026-12-20", to: "2026-12-20", items: [{ serviceId: items["20×20 ft tent"].id, quantity: 1 }], address: "1 East St, Austin" }, cust);
    expect(r.json.code).toBe("agreement_required");
  });

  it("lets the owner change delivery pricing", async () => {
    const r = (await t.call("PUT", `${B}/rentals/settings`, { deliveryBase: 2500, deliveryMaxMiles: 0 }, owner)).json.rental;
    expect(r).toMatchObject({ deliveryBase: 2500, deliveryMaxMiles: 0, deliveryFreeMiles: 10 });
    const q = (await t.call("POST", `/public/businesses/${biz.slug}/rentals/quote`, { from: PARTY, to: PARTY, items: [{ serviceId: items["Generator"].id, quantity: 1 }], address: "1 Distant Ln, Waco" })).json.quote;
    expect(q.delivery).toBeGreaterThan(2500);
  });
});
