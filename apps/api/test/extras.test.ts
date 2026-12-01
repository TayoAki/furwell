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

describe("saved cards", () => {
  it("lets the customer and the business remove a saved card", async () => {
    await t.call("POST", `/public/me/businesses/${biz.slug}/card/setup`, {}, cust);
    const card = (await t.call("GET", `/public/me/businesses/${biz.slug}/cards`, undefined, cust)).json.cards[0];
    expect((await t.call("DELETE", `/public/me/businesses/${biz.slug}/cards/pm_nope`, undefined, cust)).status).toBe(404);
    expect((await t.call("DELETE", `/public/me/businesses/${biz.slug}/cards/${card.id}`, undefined, cust)).status).toBe(204);
    expect((await t.call("GET", `/public/me/businesses/${biz.slug}/cards`, undefined, cust)).json.cards).toHaveLength(0);
    await t.call("POST", `${B}/clients/${client.id}/card/setup`, {}, owner);
    const c2 = (await t.call("GET", `${B}/clients/${client.id}/billing`, undefined, owner)).json.cards[0];
    expect((await t.call("DELETE", `${B}/clients/${client.id}/cards/${c2.id}`, undefined, owner)).status).toBe(204);
  });
});

describe("repeat stays", () => {
  it("repeats a boarding stay and a daycare day every N weeks", async () => {
    const f = (await t.call("POST", "/businesses", { name: "Pawsh Lodge", kind: "facility", careTypes: ["boarding", "daycare"], timezone: "America/New_York", lodgingUnits: 2 }, owner)).json.business;
    const F = `/businesses/${f.id}`;
    const s = (await t.call("GET", `${F}/services`, undefined, owner)).json.services;
    const cl = (await t.call("POST", `${F}/clients`, { firstName: "Ana" }, owner)).json.client;
    const pt = (await t.call("POST", `${F}/clients/${cl.id}/pets`, { name: "Bo", weightLb: 30 }, owner)).json.pet;
    const stay = (await t.call("POST", `${F}/appointments`, { careType: "boarding", clientId: cl.id, petIds: [pt.id], serviceIds: [s.find((x: any) => x.careType === "boarding" && !x.isAddon).id], checkIn: "2026-12-04", checkOut: "2026-12-06" }, owner)).json.appointment;
    const r = await t.call("POST", `${F}/appointments/${stay.id}/repeat`, { everyWeeks: 2, count: 2 }, owner);
    expect(r.json.created.map((a: any) => [a.checkIn, a.checkOut])).toEqual([["2026-12-18", "2026-12-20"], ["2027-01-01", "2027-01-03"]]);
    const day = (await t.call("POST", `${F}/appointments`, { careType: "daycare", clientId: cl.id, petIds: [pt.id], serviceIds: [s.find((x: any) => x.careType === "daycare" && !x.isAddon).id], checkIn: "2026-12-07" }, owner)).json.appointment;
    expect((await t.call("POST", `${F}/appointments/${day.id}/repeat`, { everyWeeks: 1, count: 3 }, owner)).json.created.map((a: any) => a.checkIn)).toEqual(["2026-12-14", "2026-12-21", "2026-12-28"]);
    expect((await t.call("POST", `${F}/appointments/${stay.id}/cancel-series`, {}, owner)).json.cancelled).toBe(2);
  });
});

describe("membership retries", () => {
  it("retries a declined renewal on day 3 and 7, then pauses; paying the link reactivates", async () => {
    const plan = (await t.call("POST", `${B}/membership-plans`, { name: "Club", monthlyPrice: 3000, discountPct: 10 }, owner)).json.plan;
    const mk = async (name: string) => {
      const c = (await t.call("POST", `${B}/clients`, { firstName: name, phone: `21255501${name.length}${name.charCodeAt(0) % 10}` }, owner)).json.client;
      await t.call("POST", `${B}/clients/${c.id}/card/setup`, {}, owner);
      const m = (await t.call("POST", `${B}/clients/${c.id}/memberships`, { planId: plan.id }, owner)).json.membership;
      const card = (await t.call("GET", `${B}/clients/${c.id}/billing`, undefined, owner)).json.cards[0];
      await t.call("DELETE", `${B}/clients/${c.id}/cards/${card.id}`, undefined, owner); // card goes away → renewals decline
      return { c, m };
    };
    const a = await mk("Lapsed");
    const bb = await mk("Payer");
    const status = async (cid: string) => (await t.call("GET", `${B}/clients/${cid}/billing`, undefined, owner)).json.memberships[0];
    t.setNow(new Date("2026-12-30T15:00:00Z"));
    await t.call("POST", `${B}/automations/run`, {}, owner);
    expect(await status(a.c.id)).toMatchObject({ status: "past_due", failedAttempts: 1, retryOn: "2027-01-02" });
    expect(t.sent.at(-1)).toMatch(/card was declined for your Club membership\. We'll try again in 3 days, or pay now here: .*\/i\//);

    // The second client pays the link instead.
    const inv = (await t.call("GET", `${B}/invoices?clientId=${bb.c.id}&status=open`, undefined, owner)).json.invoices[0];
    const token = inv.url.split("/i/")[1];
    await t.call("POST", `/public/invoices/${token}/pay`, {});
    [...t.payments.intents.values()].at(-1)!.status = "succeeded";
    await t.call("POST", `/public/invoices/${token}/confirm`, {});
    expect(await status(bb.c.id)).toMatchObject({ status: "active", failedAttempts: 0, periodEnd: "2027-01-30" });

    t.setNow(new Date("2027-01-02T15:00:00Z"));
    await t.call("POST", `${B}/automations/run`, {}, owner);
    expect(await status(a.c.id)).toMatchObject({ status: "past_due", failedAttempts: 2, retryOn: "2027-01-06" });
    t.setNow(new Date("2027-01-06T15:00:00Z"));
    await t.call("POST", `${B}/automations/run`, {}, owner);
    expect(await status(a.c.id)).toMatchObject({ status: "cancelled", failedAttempts: 3 });
    expect(t.sent.at(-1)).toContain("after 3 tries");
    t.setNow(NOW);
  });
});
