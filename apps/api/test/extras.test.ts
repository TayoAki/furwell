import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshApp } from "./helpers.ts";

const NOW = new Date("2026-11-30T15:00:00Z"); // Mon 10:00 New York
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, cust: string, B: string, biz: any, svc: any, client: any, pet: any, groomer: string;

beforeAll(async () => {
  t = await freshApp(NOW);
  owner = await t.signIn("owner@extras.test");
  cust = await t.signIn("me@extras.test");
  biz = (await t.call("POST", "/businesses", { name: "Pawsh", kind: "salon", timezone: "America/New_York", address: "1 Main St", city: "Brooklyn", region: "NY", postalCode: "11201" }, owner)).json.business;
  B = `/businesses/${biz.id}`;
  svc = (await t.call("GET", `${B}/services`, undefined, owner)).json.services.find((s: any) => s.name === "Full groom");
  groomer = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff[0].id;
  client = (await t.call("POST", `${B}/clients`, { firstName: "Ivy", phone: "2125550111" }, owner)).json.client;
  pet = (await t.call("POST", `${B}/clients/${client.id}/pets`, { name: "Olive", weightLb: 12 }, owner)).json.pet;
});
afterAll(async () => { await t.db.pool.end(); });

describe("repeat grooming", () => {
  it("books every 6 weeks at the same time, moving around conflicts, and cancels the rest of the series", async () => {
    const first = (await t.call("POST", `${B}/appointments`, { careType: "grooming", clientId: client.id, petIds: [pet.id], serviceIds: [svc.id], start: "2026-12-01T15:00:00Z", staffId: groomer }, owner)).json.appointment;
    // Someone else already has 10:00 on the second date (Jan 12).
    const other = (await t.call("POST", `${B}/clients`, { firstName: "Max" }, owner)).json.client;
    const op = (await t.call("POST", `${B}/clients/${other.id}/pets`, { name: "Rex", weightLb: 12 }, owner)).json.pet;
    await t.call("POST", `${B}/appointments`, { careType: "grooming", clientId: other.id, petIds: [op.id], serviceIds: [svc.id], start: "2027-01-12T15:00:00Z", staffId: groomer }, owner);
    const r = await t.call("POST", `${B}/appointments/${first.id}/repeat`, { everyWeeks: 6, count: 3 }, owner);
    expect(r.status).toBe(201);
    expect(r.json.created).toHaveLength(3);
    expect(r.json.created[0].startsAt).toBe("2027-01-12T18:00:00.000Z"); // 10:00 is taken and 11:30 would cross lunch, so 1:00 pm with the same groomer
    expect(r.json.created[1].startsAt).toBe("2027-02-23T15:00:00.000Z");
    expect(r.json.created.every((a: any) => a.seriesId === first.id)).toBe(true);
    expect((await t.call("GET", `${B}/appointments/${first.id}/series`, undefined, owner)).json.appointments).toHaveLength(4);
    expect((await t.call("POST", `${B}/appointments/${first.id}/cancel-series`, {}, owner)).json.cancelled).toBe(3);
  });
});

describe("card readers", () => {
  it("registers a reader and takes a checkout payment on it", async () => {
    expect((await t.call("POST", `${B}/terminal/readers`, { registrationCode: "simulated-wpe", label: "Front desk" }, owner)).json.code).toBe("stripe_not_connected");
    await t.call("POST", `${B}/billing/connect`, {}, owner);
    const reader = (await t.call("POST", `${B}/terminal/readers`, { registrationCode: "simulated-wpe", label: "Front desk" }, owner)).json.reader;
    expect((await t.call("GET", `${B}/terminal/readers`, undefined, owner)).json.readers).toHaveLength(1);
    const a = (await t.call("POST", `${B}/appointments`, { careType: "grooming", clientId: client.id, petIds: [pet.id], serviceIds: [svc.id], start: "2026-12-02T15:00:00Z", staffId: groomer }, owner)).json.appointment;
    await t.call("POST", `${B}/appointments/${a.id}/status`, { status: "checked_in" }, owner);
    const co = await t.call("POST", `${B}/appointments/${a.id}/checkout`, { method: "terminal", readerId: reader.id, tip: 500 }, owner);
    expect(co.json).toMatchObject({ status: "pending", onReader: true });
    const done = await t.call("POST", `${B}/invoices/${co.json.invoice.id}/refresh`, {}, owner);
    expect(done.json.invoice).toMatchObject({ status: "paid", paid: 6500 + 500 });
    expect((await t.call("GET", `${B}/appointments/${a.id}`, undefined, owner)).json.appointment.status).toBe("completed");
  });
});

describe("customer app endpoints", () => {
  it("lets a customer add, edit and remove pets and see saved cards", async () => {
    const p = await t.call("POST", `/public/me/businesses/${biz.slug}/pets`, { name: "Juno", weightLb: 55, breed: "Lab" }, cust);
    expect(p.json.pet).toMatchObject({ name: "Juno", size: "large" });
    await t.call("PATCH", `/public/me/businesses/${biz.slug}/pets/${p.json.pet.id}`, { weightLb: 18 }, cust);
    expect((await t.call("GET", `/public/me/businesses/${biz.slug}/pets`, undefined, cust)).json.pets[0]).toMatchObject({ size: "small" });
    expect((await t.call("PATCH", `/public/me/businesses/${biz.slug}/pets/${pet.id}`, { name: "Stolen" }, cust)).status).toBe(404);
    await t.call("POST", `/public/me/businesses/${biz.slug}/card/setup`, {}, cust);
    expect((await t.call("GET", `/public/me/businesses/${biz.slug}/cards`, undefined, cust)).json.cards[0]).toMatchObject({ last4: "4242" });
    expect((await t.call("DELETE", `/public/me/businesses/${biz.slug}/pets/${p.json.pet.id}`, undefined, cust)).status).toBe(204);
    expect((await t.call("GET", `/public/me/businesses/${biz.slug}/pets`, undefined, cust)).json.pets).toHaveLength(0);
  });

  it("rate-limits sign-in codes", async () => {
    process.env.RATE_LIMIT = "on";
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await t.call("POST", "/auth/start", { email: "spam@x.test" })).status);
    process.env.RATE_LIMIT = "off";
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
  });
});
