import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Ai } from "../src/lib/ai.ts";
import { INDUSTRIES } from "@furwell/core";
import { businesses } from "../src/db/schema.ts";
import { freshApp } from "./helpers.ts";

let catalog: any[] = [];
// The model "prices" a garland at $1 and invents an item: both must be ignored.
const ai: Ai = { async create() {
  const g8 = catalog.find((s) => s.name === "8 ft organic garland"), arch = catalog.find((s) => s.name === "Balloon arch (up to 16 ft)"), td = catalog.find((s) => s.name === "Takedown after the event");
  return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ options: [
    { name: "Garland", description: "Assumed one wall.", lines: [{ serviceId: g8.id, quantity: 1, unitPrice: 100 }, { serviceId: "not-real", quantity: 3 }] },
    { name: "Arch + takedown", lines: [{ serviceId: arch.id, quantity: 1 }, { serviceId: td.id, quantity: 1 }] },
  ] }) }] };
} };

let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, biz: any, B: string, token: string, quoteId: string, apptId: string;
const PARTY = "2026-12-19"; // a Saturday, 17 days out

beforeAll(async () => {
  t = await freshApp(new Date("2026-12-02T15:00:00Z"), { ai });
  owner = await t.signIn("owner@popballoons.test");
});
afterAll(async () => { await t.db.pool.end(); });

describe("balloon decor setup", () => {
  it("opens for sign-up with installs, set items, quote-only work and backdrop rentals", async () => {
    biz = (await t.call("POST", "/businesses", { name: "Pop Art Balloons", industry: "balloons", kind: "events", timezone: "America/Chicago", city: "Austin", address: "100 Congress Ave, Austin", lat: 30.265, lng: -97.744 }, owner)).json.business;
    B = `/businesses/${biz.id}`;
    expect(biz).toMatchObject({ kind: "events", careTypes: ["event", "rental"] });
    expect(biz.settings.depositPct).toBe(50);
    catalog = (await t.call("GET", `${B}/services`, undefined, owner)).json.services;
    expect(catalog.filter((s) => s.careType === "event")).toHaveLength(INDUSTRIES.balloons.starter.event!.length);
    expect(catalog.find((s) => s.name === "8 ft organic garland")).toMatchObject({ bookableOnline: false, price: { medium: 35000 } });
    expect(catalog.find((s) => s.name === "Marquee number (4 ft)")).toMatchObject({ careType: "rental", stock: 4 });
    const site = (await t.call("GET", `/public/sites/${biz.slug}`)).json.site;
    expect(site).toMatchObject({ focus: "event", headline: "Balloon garlands, arches and decor in Austin." });
    const items = (await t.call("GET", `/public/businesses/${biz.slug}/event-items`)).json.items.map((i: any) => i.name);
    expect(items).toContain("Balloon bouquet");
    expect(items).not.toContain("8 ft organic garland");
  });
});

describe("quote request → quote → accept → deposit", () => {
  it("takes a request with inspiration photos, saves a lead and a draft quote, and replies fast", async () => {
    const up = (await t.call("POST", `/public/businesses/${biz.slug}/uploads`, { contentType: "image/jpeg", size: 120_000 })).json;
    expect(up.fileUrl).toContain(`/files/b/${biz.id}/inspo/`);
    const bad = await t.call("POST", `/public/businesses/${biz.slug}/inquiries`, { name: "Rae Kim", email: "rae@home.test", photos: ["https://evil.test/x.jpg"] });
    expect(bad.status).toBe(400);
    const n = t.sent.length;
    const r = await t.call("POST", `/public/businesses/${biz.slug}/inquiries`, {
      name: "Rae Kim", email: "Rae@Home.test", phone: "+15125550111", eventType: "Baby shower", eventDate: PARTY, venue: "Our backyard", venueAddress: "1 East St, Austin",
      colors: ["sage", "cream", "gold"], size: "A garland (up to 8 ft)", budget: "$400–$800", guests: "40", message: "Something soft and organic over the dessert table.", photos: [up.fileUrl],
    });
    expect(r.status).toBe(201);
    expect(t.sent.slice(n).some((m) => m.startsWith("+15125550111") && m.includes("will send your quote soon"))).toBe(true);
    const list = (await t.call("GET", `${B}/quotes`, undefined, owner)).json.quotes;
    expect(list[0]).toMatchObject({ status: "draft", title: "Baby shower · A garland (up to 8 ft)", photos: 1, options: 0 });
    quoteId = list[0].id;
    const q = (await t.call("GET", `${B}/quotes/${quoteId}`, undefined, owner)).json.quote;
    expect(q.details).toMatchObject({ colors: ["sage", "cream", "gold"], budget: "$400–$800" });
    expect(q.lat).toBeCloseTo(30.2672);
    const leads = (await t.call("GET", `${B}/leads`, undefined, owner)).json.leads;
    expect(leads[0]).toMatchObject({ name: "Rae Kim", status: "contacted" });
  });

  it("AI drafts options at catalog prices only", async () => {
    const q = (await t.call("POST", `${B}/quotes/${quoteId}/ai-draft`, {}, owner)).json.quote;
    expect(q.aiDrafted).toBe(true);
    expect(q.options.map((o: any) => o.name)).toEqual(["Garland", "Arch + takedown"]);
    expect(q.options[0].lines).toEqual([expect.objectContaining({ name: "8 ft organic garland", unitPrice: 35000, quantity: 1 })]);
    expect(q.options[0]).toMatchObject({ total: 35000, deposit: 17500 });
    expect(q.options[1].total).toBe(65000 + 7500);
  });

  it("sends the quote, and the customer's first view tells the team", async () => {
    await t.call("PATCH", `${B}/quotes/${quoteId}`, { installFromMin: 600, readyByMin: 780, takedown: true, takedownDate: PARTY, takedownFromMin: 1200, discount: 2500 }, owner);
    const n = t.sent.length;
    const q = (await t.call("POST", `${B}/quotes/${quoteId}/send`, {}, owner)).json.quote;
    expect(q.status).toBe("sent");
    token = q.link.split("/q/")[1];
    expect(t.sent.slice(n).some((m) => m.includes("2 options, from $325.00") && m.includes(`/q/${token}`))).toBe(true);
    const view = (await t.call("GET", `/public/quotes/${token}`)).json;
    expect(view.quote).toMatchObject({ status: "viewed", number: 1001 });
    expect(view.quote.token).toBeUndefined();
    expect(view.quote.options[0].total).toBe(35000 - 2500);
  });

  it("asks for the agreement, then books the job with a takedown and starts the deposit", async () => {
    await t.call("POST", `${B}/agreements`, { title: "Event decor agreement", body: "Deposit is non-refundable.", requiredFor: ["event"] }, owner);
    await t.db.update(businesses).set({ stripeAccountId: "acct_test", chargesEnabled: true }).where(eq(businesses.id, biz.id));
    const view = (await t.call("GET", `/public/quotes/${token}`)).json;
    expect(view.agreements.map((a: any) => a.title)).toEqual(["Event decor agreement"]);
    const garland = view.quote.options[0].id;
    expect((await t.call("POST", `/public/quotes/${token}/accept`, { optionId: garland })).json.code).toBe("agreement_required");
    const r = (await t.call("POST", `/public/quotes/${token}/accept`, { optionId: garland, signedName: "Rae Kim" })).json;
    expect(r.appointment).toMatchObject({ careType: "event", checkIn: PARTY, subtotal: 32500, depositDue: 16250, address: "1 East St, Austin" });
    expect(r.payment.amount).toBe(16250);
    apptId = r.appointment.id;
    expect((await t.call("POST", `/public/quotes/${token}/accept`, { optionId: garland, signedName: "Rae Kim" })).json.already).toBe(true);
    t.payments.intents.get([...t.payments.intents.keys()].at(-1)!)!.status = "succeeded";
    const paid = (await t.call("POST", `/public/quotes/${token}/payment-confirmed`, {})).json.booking;
    expect(paid).toMatchObject({ paid: 16250, total: 32500 });
    const after = (await t.call("GET", `/public/quotes/${token}`)).json;
    expect(after.quote.status).toBe("accepted");
    expect(after.booking).toMatchObject({ paid: 16250, total: 32500 });
  });
});

describe("jobs per day, install and takedown, materials, balance", () => {
  it("caps jobs per day and shows why a day is closed", async () => {
    await t.call("PUT", `${B}/events/settings`, { blackoutDates: ["2026-12-25"] }, owner);
    const days = (await t.call("GET", `/public/businesses/${biz.slug}/event-days?from=2026-12-03&days=23`)).json.days;
    expect(days.find((d: any) => d.date === "2026-12-03")).toMatchObject({ open: false, reason: "too_soon" });
    expect(days.find((d: any) => d.date === "2026-12-25")).toMatchObject({ open: false, reason: "blackout" });
    expect(days.find((d: any) => d.date === PARTY)).toMatchObject({ open: true });
    const cust = await t.signIn("lee@home.test");
    const bouquet = catalog.find((s) => s.name === "Balloon bouquet");
    const book = () => t.call("POST", `/public/me/businesses/${biz.slug}/events`, { date: PARTY, items: [{ serviceId: bouquet.id, quantity: 2 }], address: "5 West Way, Austin" }, cust);
    expect((await book()).json.code).toBe("agreement_required");
    const ag = (await t.call("GET", `${B}/agreements`, undefined, owner)).json.agreements[0];
    await t.call("POST", `/public/me/businesses/${biz.slug}/agreements/${ag.id}/sign`, { signedName: "Lee Home" }, cust);
    const second = await book();
    expect(second.status).toBe(201);
    expect(second.json.appointment).toMatchObject({ subtotal: 13000, depositDue: 6500 });
    const third = await book();
    expect(third.json.code).toBe("day_full");
    expect((await t.call("GET", `/public/businesses/${biz.slug}/event-days?from=${PARTY}&days=1`)).json.days[0]).toMatchObject({ open: false, reason: "full" });
  });

  it("lets staff book by phone, past the limit only when they say so", async () => {
    const cl = (await t.call("POST", `${B}/clients`, { firstName: "Phone", lastName: "Caller", phone: "+15125550133" }, owner)).json.client;
    const job = { clientId: cl.id, date: PARTY, lines: [{ name: "Custom ceiling install", quantity: 1, unitPrice: 120000 }], venueAddress: "9 North Rd, Austin", depositPct: 30 };
    expect((await t.call("POST", `${B}/events`, job, owner)).json.code).toBe("day_full");
    const ok = await t.call("POST", `${B}/events`, { ...job, force: true }, owner);
    expect(ok.status).toBe(201);
    expect(ok.json.appointment).toMatchObject({ subtotal: 120000, depositDue: 36000, source: "staff" });
    const rental = (await t.call("POST", `${B}/rentals`, { clientId: cl.id, from: PARTY, to: PARTY, items: [{ serviceId: catalog.find((s) => s.name === "Shimmer wall").id, quantity: 1 }], address: "9 North Rd, Austin" }, owner));
    expect(rental.status).toBe(201);
    expect(rental.json.appointment).toMatchObject({ careType: "rental", source: "staff" });
  });

  it("gives the crew a job sheet and texts at each step", async () => {
    const run = (await t.call("GET", `${B}/events/run?date=${PARTY}`, undefined, owner)).json.jobs;
    const rae = run.filter((j: any) => j.client?.firstName === "Rae");
    expect(rae.map((j: any) => j.type)).toEqual(["install", "takedown"]);
    expect(rae[0]).toMatchObject({ from: "10:00 AM", readyBy: "1:00 PM", venue: "Our backyard", balance: 16250, items: [{ name: "8 ft organic garland", quantity: 1 }] });
    expect(rae[0].details.colors).toEqual(["sage", "cream", "gold"]);
    expect(rae[0].photos).toHaveLength(1);
    const cal = (await t.call("GET", `${B}/calendar?date=${PARTY}`, undefined, owner)).json.appointments;
    expect(cal.filter((a: any) => a.careType === "event")).toHaveLength(4);
    const step = (id: string, s: string, photoUrl?: string) => t.call("POST", `${B}/events/${id}/step`, { step: s, photoUrl }, owner);
    expect((await step(rae[0].appointmentId, "taken_down")).json.code).toBe("not_takedown");
    const n = t.sent.length;
    await step(rae[0].appointmentId, "on_way");
    await step(rae[0].appointmentId, "installed", "https://api.test/files/b/x/job.jpg");
    await step(rae[1].appointmentId, "taken_down");
    const msgs = t.sent.slice(n).filter((m) => m.startsWith("+15125550111"));
    expect(msgs).toHaveLength(3);
    expect(msgs[1]).toContain("all set up");
    expect(msgs[1]).toContain("Balance due: $162.50");
  });

  it("adds up the supplies to order, with an order-by date", async () => {
    const m = (await t.call("GET", `${B}/events/materials?from=${PARTY}&to=${PARTY}`, undefined, owner)).json;
    expect(m.materials).toEqual(expect.arrayContaining([{ item: "5 in latex balloon", quantity: 60 }, { item: "11 in latex balloon", quantity: 50 + 14 }, { item: "Ribbon (ft)", quantity: 56 }]));
    expect(m.jobs.find((j: any) => j.client === "Rae Kim")).toMatchObject({ orderBy: "2026-12-14" });
  });

  it("asks for the balance two days out, once", async () => {
    t.setNow(new Date("2026-12-17T15:00:00Z"));
    const n = t.sent.length;
    await t.call("POST", `${B}/automations/run`, {}, owner);
    await t.call("POST", `${B}/automations/run`, {}, owner);
    const asks = t.sent.slice(n).filter((m) => m.includes("balance for 2026-12-19 is due"));
    expect(asks.filter((m) => m.startsWith("+15125550111"))).toHaveLength(1);
    expect(asks.find((m) => m.startsWith("+15125550111"))).toContain(`/q/${token}`);
  });

  it("keeps a non-refundable deposit when the customer cancels, and cancels the takedown too", async () => {
    t.setNow(new Date("2026-12-02T15:00:00Z"));
    const cl2 = (await t.call("POST", `${B}/clients`, { firstName: "Dee", lastName: "Cancel", email: "dee@home.test" }, owner)).json.client;
    const job = (await t.call("POST", `${B}/events`, { clientId: cl2.id, date: "2026-12-20", items: [{ serviceId: catalog.find((s) => s.name === "Balloon column pair").id, quantity: 1 }], takedown: { date: "2026-12-21" } }, owner)).json;
    const { appointments: A } = await import("../src/db/schema.ts");
    await t.db.update(A).set({ amountPaid: job.appointment.depositDue, stripePaymentIntentId: "pi_x", paymentStatus: "deposit_paid" }).where(eq(A.id, job.appointment.id));
    const dee = await t.signIn("dee@home.test");
    await t.call("GET", `/public/me/businesses/${biz.slug}/profile`, undefined, dee);
    const { clients: C } = await import("../src/db/schema.ts");
    const { users: U } = await import("../src/db/schema.ts");
    const [u] = await t.db.select().from(U).where(eq(U.email, "dee@home.test"));
    await t.db.update(C).set({ userId: u!.id }).where(eq(C.id, cl2.id));
    const r = (await t.call("POST", `/public/me/bookings/${job.appointment.id}/cancel`, { reason: "Party moved" }, dee)).json.appointment;
    expect(r).toMatchObject({ status: "cancelled", amountPaid: 15000 });
    const td = (await t.call("GET", `${B}/calendar?date=2026-12-21`, undefined, owner)).json.appointments.find((a: any) => a.id === job.takedown.id);
    expect(td.status).toBe("cancelled");
  });

  it("nudges an unanswered quote on day 2, once", async () => {
    const cl = (await t.call("POST", `${B}/clients`, { firstName: "Sam", lastName: "Slow", phone: "+15125550144" }, owner)).json.client;
    const q = (await t.call("POST", `${B}/quotes`, { clientId: cl.id, title: "Birthday", eventDate: "2026-12-27", options: [{ name: "Bouquets", lines: [{ name: "Balloon bouquet", quantity: 3, unitPrice: 6500, serviceId: catalog.find((s) => s.name === "Balloon bouquet").id }] }] }, owner)).json.quote;
    await t.call("POST", `${B}/quotes/${q.id}/send`, {}, owner);
    t.setNow(new Date("2026-12-04T16:00:00Z"));
    const n = t.sent.length;
    await t.call("POST", `${B}/automations/run`, {}, owner);
    await t.call("POST", `${B}/automations/run`, {}, owner);
    expect(t.sent.slice(n).filter((m) => m.startsWith("+15125550144") && m.includes("just checking you saw your quote"))).toHaveLength(1);
  });
});
