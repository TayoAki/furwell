import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ai, AiBlock, AiMessage } from "../src/lib/ai.ts";
import { freshApp } from "./helpers.ts";

// Monday 30 Nov 2026, 10:00 in New York.
const NOW = new Date("2026-11-30T15:00:00Z");
const TUE10 = "2026-12-01T15:00:00.000Z";

/** A scripted "model": reads tool results from the transcript and books the first open time. */
const fakeAi: Ai = {
  async create({ messages }) {
    const results = messages.flatMap((m: AiMessage) => (Array.isArray(m.content) ? m.content : [])).filter((b: AiBlock) => b.type === "tool_result") as Extract<AiBlock, { type: "tool_result" }>[];
    const last = messages.at(-1)!;
    const use = (name: string, input: Record<string, unknown>) => ({ stop_reason: "tool_use", content: [{ type: "tool_use" as const, id: `t${results.length}`, name, input }] });
    if (typeof last.content === "string") return use("get_business_info", {});
    if (results.length === 1) {
      const info = JSON.parse(results[0]!.content);
      return use("check_availability", { service_ids: [info.services.find((s: any) => s.name === "Full groom").id], date: "2026-12-01", pet_weight_lb: 18 });
    }
    if (results.length === 2) {
      const ids = messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).find((b: any) => b.type === "tool_use" && b.name === "check_availability").input.service_ids;
      const avail = JSON.parse(results[1]!.content);
      return use("request_booking", { customer_name: "Dana Fox", phone: "(212) 555-0199", pet_name: "Pip", pet_weight_lb: 18, service_ids: ids, start: avail.times[0].start });
    }
    const booked = JSON.parse(results.at(-1)!.content);
    return { stop_reason: "end_turn", content: [{ type: "text" as const, text: `Booked! Ref ${booked.ref} for ${booked.when}. The team will confirm.` }] };
  },
};

let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, cust: string, B: string, biz: any, svc: Record<string, any>, client: any, pet: any, groomer: string;

beforeAll(async () => {
  t = await freshApp(NOW, { ai: fakeAi });
  owner = await t.signIn("owner@crm.test");
  cust = await t.signIn("cust@home.test");
  const r = await t.call("POST", "/businesses", { name: "Suds & Snips", kind: "hybrid", careTypes: ["grooming"], timezone: "America/New_York", lat: 40.71, lng: -73.96, city: "Brooklyn" }, owner);
  biz = r.json.business;
  B = `/businesses/${biz.id}`;
  svc = Object.fromEntries((await t.call("GET", `${B}/services`, undefined, owner)).json.services.map((s: any) => [s.name, s]));
  groomer = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff[0].id;
  await t.call("PATCH", `${B}/staff/${groomer}`, { commissionPct: 40 }, owner);
  await t.call("PATCH", B, { listed: true, settings: { taxPct: 8, noShowFeePct: 50 } }, owner);
  client = (await t.call("POST", `${B}/clients`, { firstName: "Mia", lastName: "Stone", phone: "(212) 555-0101", email: "mia@home.test", marketingOptIn: true }, owner)).json.client;
  pet = (await t.call("POST", `${B}/clients/${client.id}/pets`, { name: "Biscuit", weightLb: 15, vaccines: [{ name: "Rabies", expiresOn: "2026-11-28" }] }, owner)).json.pet;
});
afterAll(async () => { await t.db.pool.end(); });

const book = (start: string, petIds = [pet.id], serviceIds = [svc["Full groom"].id]) =>
  t.call("POST", `${B}/appointments`, { careType: "grooming", clientId: client.id, petIds, serviceIds, start, staffId: groomer }, owner);

describe("Phase 3: CRM & messaging", () => {
  it("texts a client, receives a reply by SMS, and honours STOP", async () => {
    const out = await t.call("POST", `${B}/clients/${client.id}/messages`, { body: "Hi Mia!" }, owner);
    expect(out.json.delivered).toBe("sms");
    expect(t.sent.at(-1)).toBe("+12125550101|sms|Hi Mia!");
    const hook = await t.app.request("/webhooks/twilio", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "From=%2B12125550101&Body=Can+we+do+Friday%3F" });
    expect(hook.status).toBe(200);
    const inbox = (await t.call("GET", `${B}/inbox`, undefined, owner)).json.conversations;
    expect(inbox[0]).toMatchObject({ clientId: client.id, last: "Can we do Friday?", unread: 1 });
    const thread = (await t.call("GET", `${B}/clients/${client.id}/messages`, undefined, owner)).json.messages;
    expect(thread.map((m: any) => m.direction)).toEqual(["out", "in"]);
    expect((await t.call("GET", `${B}/inbox`, undefined, owner)).json.conversations[0].unread).toBe(0);
    await t.app.request("/webhooks/twilio", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "From=%2B12125550101&Body=STOP" });
    expect((await t.call("GET", `${B}/clients/${client.id}/messages`, undefined, owner)).json.client.smsOptOut).toBe(true);
    expect((await t.call("POST", `${B}/clients/${client.id}/messages`, { body: "promo" }, owner)).json.delivered).toBe("email");
    await t.app.request("/webhooks/twilio", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "From=%2B12125550101&Body=START" });
  });

  it("previews a segment and sends a campaign only to opted-in clients", async () => {
    await t.call("POST", `${B}/clients`, { firstName: "Noel", phone: "2125550102" }, owner); // not opted in
    await t.call("PATCH", `${B}/clients/${client.id}`, { marketingOptIn: true }, owner); // STOP earlier removed her from marketing
    const prev = await t.call("POST", `${B}/segments/preview`, { segment: { vaccineDue: true } }, owner);
    expect(prev.json.count).toBe(1);
    const camp = await t.call("POST", `${B}/campaigns`, { name: "Holiday", body: "Hi {firstName}, holiday slots at {business} are open!", segment: {} }, owner);
    expect(camp.json.campaign).toMatchObject({ sentCount: 1 });
    expect(t.sent.at(-1)).toContain("Hi Mia, holiday slots at Suds & Snips are open! Reply STOP to opt out.");
  });

  it("captures leads from the booking page and converts them to clients", async () => {
    const l = await t.call("POST", `/public/businesses/${biz.slug}/leads`, { name: "Ray Park", phone: "2125550177", interest: "Doodle groom" });
    expect(l.status).toBe(201);
    const leads = (await t.call("GET", `${B}/leads`, undefined, owner)).json.leads;
    expect(leads[0]).toMatchObject({ name: "Ray Park", status: "contacted" });
    const conv = await t.call("POST", `${B}/leads/${leads[0].id}/convert`, {}, owner);
    expect(conv.status).toBe(201);
    expect((await t.call("GET", `${B}/leads`, undefined, owner)).json.leads[0]).toMatchObject({ status: "won", clientId: conv.json.clientId });
  });

  it("requires a signed agreement before online booking; editing it asks for a new signature", async () => {
    const a = (await t.call("POST", `${B}/agreements`, { title: "Grooming waiver", body: "Matted coats may need shaving.", requiredFor: ["grooming"] }, owner)).json.agreement;
    const slots = (await t.call("GET", `/public/businesses/${biz.slug}/availability?careType=grooming&date=2026-12-02&serviceIds=${svc["Bath & brush"].id}&sizes=small`)).json.slots;
    const tryBook = () => t.call("POST", `/public/me/businesses/${biz.slug}/bookings`, { careType: "grooming", serviceIds: [svc["Bath & brush"].id], newPets: [{ name: "Rex", weightLb: 10 }], start: slots[0].start }, cust);
    expect((await tryBook()).json.code).toBe("agreement_required");
    expect((await t.call("GET", `/public/me/businesses/${biz.slug}/agreements?careType=grooming`, undefined, cust)).json.missing).toHaveLength(1);
    expect((await t.call("POST", `/public/me/businesses/${biz.slug}/agreements/${a.id}/sign`, { signedName: "Cass Home" }, cust)).status).toBe(201);
    expect((await tryBook()).status).toBe(201);
    await t.call("PATCH", `${B}/agreements/${a.id}`, { body: "New wording." }, owner);
    expect((await t.call("GET", `/public/me/businesses/${biz.slug}/agreements?careType=grooming`, undefined, cust)).json.missing).toHaveLength(1);
    await t.call("PATCH", `${B}/agreements/${a.id}`, { active: false }, owner);
  });

  it("sends reminders, vaccine alerts and review requests once each", async () => {
    const appt = (await book(TUE10)).json.appointment;
    const first = (await t.call("POST", `${B}/automations/run`, {}, owner)).json.sent;
    expect(first.reminders).toBeGreaterThanOrEqual(1);
    expect(first.vaccines).toBe(1);
    expect(t.sent.some((m) => m.includes("Biscuit's Rabies vaccine expired 2026-11-28"))).toBe(true);
    const again = (await t.call("POST", `${B}/automations/run`, {}, owner)).json.sent;
    expect(again).toMatchObject({ reminders: 0, vaccines: 0 });
    const vax = (await t.call("GET", `${B}/vaccines?days=30`, undefined, owner)).json.vaccines;
    expect(vax[0]).toMatchObject({ pet: "Biscuit", vaccine: "Rabies", nextVisit: "2026-12-01" });

    for (const s of ["checked_in", "in_progress", "ready", "completed"]) await t.call("POST", `${B}/appointments/${appt.id}/status`, { status: s }, owner);
    t.setNow(new Date("2026-12-02T15:00:00Z"));
    expect((await t.call("POST", `${B}/automations/run`, {}, owner)).json.sent.reviews).toBe(1);
    expect(t.sent.at(-1)).toContain(`/b/${biz.slug}/review/${appt.id}`);
    t.setNow(NOW);
  });

  it("sends a report card the owner can open by link", async () => {
    const appt = (await t.call("GET", `${B}/calendar?date=2026-12-01`, undefined, owner)).json.appointments.find((a: any) => a.clientId === client.id);
    const rc = await t.call("POST", `${B}/appointments/${appt.id}/report-card`, { petId: pet.id, mood: "great", notes: "Sat like a champ", photos: ["https://api.test/files/a.jpg"], checklist: { nails: true, ears: true }, nextVisitWeeks: 6 }, owner);
    expect(rc.status).toBe(201);
    const token = rc.json.url.split("/r/")[1];
    const pub = (await t.call("GET", `/public/report-cards/${token}`)).json;
    expect(pub).toMatchObject({ reportCard: { mood: "great", nextVisitWeeks: 6 }, pet: { name: "Biscuit" }, business: { name: "Suds & Snips" } });
    expect(pub.reportCard.token).toBeUndefined();
  });
});

describe("Phase 4: checkout", () => {
  let shampoo: any;
  it("checks out a visit with retail, tax and a tip; stock drops; the groomer gets commission and the tip", async () => {
    shampoo = (await t.call("POST", `${B}/products`, { name: "Oatmeal shampoo", price: 1500, cost: 600, stock: 10 }, owner)).json.product;
    const appt = (await book("2026-12-02T15:00:00Z")).json.appointment;
    await t.call("POST", `${B}/appointments/${appt.id}/status`, { status: "checked_in" }, owner);
    const bill = (await t.call("POST", `${B}/appointments/${appt.id}/bill`, { products: [{ productId: shampoo.id, qty: 2 }], tip: 1000 }, owner)).json;
    expect(bill).toMatchObject({ subtotal: 6500 + 3000, tax: 240, tip: 1000, total: 6500 + 3000 + 240 + 1000 });
    const co = await t.call("POST", `${B}/appointments/${appt.id}/checkout`, { products: [{ productId: shampoo.id, qty: 2 }], tip: 1000, method: "cash" }, owner);
    expect(co.json).toMatchObject({ status: "paid", invoice: { status: "paid", total: 10740, paid: 10740 } });
    expect((await t.call("GET", `${B}/products`, undefined, owner)).json.products[0].stock).toBe(8);
    expect((await t.call("GET", `${B}/appointments/${appt.id}`, undefined, owner)).json.appointment).toMatchObject({ status: "completed", paymentStatus: "paid" });
    expect((await t.call("POST", `${B}/appointments/${appt.id}/checkout`, { method: "cash" }, owner)).json.code).toBe("already_paid");
    const pay = (await t.call("GET", `${B}/reports/payroll?from=2026-11-30&to=2026-12-31`, undefined, owner)).json;
    const g = pay.staff.find((s: any) => s.staffId === groomer);
    expect(g).toMatchObject({ tips: 1000 });
    expect(g.commission).toBe(Math.round(g.revenue * 0.4));
  });

  it("sells a package and redeems a credit at checkout", async () => {
    const pkg = (await t.call("POST", `${B}/packages`, { name: "5 full grooms", price: 26000, items: [{ serviceId: svc["Full groom"].id, qty: 5 }] }, owner)).json.package;
    const sold = await t.call("POST", `${B}/clients/${client.id}/packages`, { packageId: pkg.id, method: "cash" }, owner);
    expect(sold.json.clientPackage.credits[svc["Full groom"].id]).toBe(5);
    const appt = (await book("2026-12-03T15:00:00Z")).json.appointment;
    await t.call("POST", `${B}/appointments/${appt.id}/status`, { status: "checked_in" }, owner);
    const co = await t.call("POST", `${B}/appointments/${appt.id}/checkout`, { method: "cash" }, owner);
    expect(co.json.invoice).toMatchObject({ total: 0, status: "paid" });
    const billing = (await t.call("GET", `${B}/clients/${client.id}/billing`, undefined, owner)).json;
    expect(billing.packages[0].credits[svc["Full groom"].id]).toBe(4);
  });

  it("saves a card, enrols a membership, discounts the next visit, and charges a no-show fee to the card", async () => {
    await t.call("POST", `${B}/billing/connect`, {}, owner);
    expect((await t.call("POST", `${B}/clients/${client.id}/memberships`, { planId: "00000000-0000-0000-0000-000000000000" }, owner)).status).toBe(404);
    const plan = (await t.call("POST", `${B}/membership-plans`, { name: "Club", monthlyPrice: 2900, discountPct: 10 }, owner)).json.plan;
    expect((await t.call("POST", `${B}/clients/${client.id}/memberships`, { planId: plan.id }, owner)).json.code).toBe("card_declined");
    expect((await t.call("POST", `${B}/clients/${client.id}/card/setup`, {}, owner)).json.clientSecret).toMatch(/secret/);
    expect((await t.call("POST", `${B}/clients/${client.id}/memberships`, { planId: plan.id }, owner)).status).toBe(201);
    const appt = (await book("2026-12-04T15:00:00Z", [pet.id], [svc["Bath & brush"].id])).json.appointment;
    const bill = (await t.call("POST", `${B}/appointments/${appt.id}/bill`, { usePackage: false }, owner)).json;
    expect(bill).toMatchObject({ subtotal: 4000, discount: 400, total: 3600, cardOnFile: true });
    const ns = (await book("2026-12-05T15:00:00Z", [pet.id], [svc["Bath & brush"].id])).json.appointment;
    await t.call("POST", `${B}/appointments/${ns.id}/status`, { status: "no_show" }, owner);
    const inv = (await t.call("GET", `${B}/invoices?clientId=${client.id}`, undefined, owner)).json.invoices.find((i: any) => i.appointmentId === ns.id);
    expect(inv).toMatchObject({ total: 2000, status: "paid" });
  });

  it("sends an invoice the client pays by link", async () => {
    const r = await t.call("POST", `${B}/invoices`, { clientId: client.id, lines: [{ name: "De-shedding add-on", qty: 1, unitPrice: 2500 }] }, owner);
    const token = r.json.url.split("/i/")[1];
    expect((await t.call("GET", `/public/invoices/${token}`)).json.invoice).toMatchObject({ total: 2500, status: "open" });
    const pay = await t.call("POST", `/public/invoices/${token}/pay`, {});
    expect(pay.json).toMatchObject({ status: "pending" });
    const pi = [...t.payments.intents.entries()].at(-1)!;
    pi[1].status = "succeeded";
    expect((await t.call("POST", `/public/invoices/${token}/confirm`, {})).json).toMatchObject({ status: "paid", paid: 2500 });
    expect((await t.call("POST", `/public/invoices/${token}/confirm`, {})).json.paid).toBe(2500);
  });
});

describe("Phase 5: marketplace & reviews", () => {
  it("finds listed businesses near a place with a starting price, and lets owners reply to reviews", async () => {
    const s = (await t.call("GET", `/public/marketplace/search?lat=40.72&lng=-73.95&careType=grooming`)).json.results;
    expect(s[0]).toMatchObject({ slug: biz.slug, fromPrice: 4000 });
    expect((await t.call("GET", `/public/marketplace/search?lat=34.05&lng=-118.24&careType=grooming`)).json.results).toHaveLength(0);
    const mine = (await t.call("GET", "/public/me/bookings", undefined, cust)).json.bookings[0];
    for (const st of ["checked_in", "in_progress", "ready", "completed"]) await t.call("POST", `${B}/appointments/${mine.id}/status`, { status: st }, owner);
    expect((await t.call("POST", `/public/me/bookings/${mine.id}/review`, { rating: 5, body: "Rex looks amazing" }, cust)).status).toBe(201);
    const rv = (await t.call("GET", `${B}/reviews`, undefined, owner)).json.reviews[0];
    await t.call("POST", `${B}/reviews/${rv.id}/reply`, { reply: "Thank you!" }, owner);
    const pub = (await t.call("GET", `/public/businesses/${biz.slug}/reviews`)).json;
    expect(pub).toMatchObject({ count: 1, reviews: [{ rating: 5, reply: "Thank you!" }] });
    expect(pub.histogram[0]).toEqual({ stars: 5, n: 1 });
  });
});

describe("Phase 6: scale, data & AI", () => {
  it("reports KPIs: revenue, no-shows, rebooking, utilization", async () => {
    const k = (await t.call("GET", `${B}/reports/kpis?from=2026-11-30&to=2026-12-06`, undefined, owner)).json;
    expect(k.volume.bookings).toBeGreaterThanOrEqual(5);
    expect(k.volume.noShowRate).toBeGreaterThan(0);
    expect(k.revenue.collected).toBeGreaterThan(0);
    expect(k.utilization).toBeGreaterThan(0);
    expect(k.recurring.members).toBe(1);
  });

  it("imports clients and pets from a CSV, matching existing clients", async () => {
    const csv = 'First Name,Last Name,Email,Phone,Pet Name,Breed,Weight\nMia,Stone,mia@home.test,,Luna,Poodle,8\n"Ortiz, Jr",Sam,sam@x.test,212-555-0144,"Max, Bella",,\n,,,,,,\nZed,,,,,,';
    const dry = (await t.call("POST", `${B}/import/clients`, { csv, dryRun: true }, owner)).json;
    expect(dry).toMatchObject({ rows: 3, created: 2, matched: 1, pets: 3 });
    const real = (await t.call("POST", `${B}/import/clients`, { csv, dryRun: false }, owner)).json;
    expect(real).toMatchObject({ created: 2, matched: 1, pets: 3 });
    const mia = (await t.call("GET", `${B}/clients/${client.id}`, undefined, owner)).json.pets.map((p: any) => p.name).sort();
    expect(mia).toEqual(["Biscuit", "Luna"]);
  });

  it("groups locations into an organization; org admins can run every location", async () => {
    const second = (await t.call("POST", "/businesses", { name: "Suds & Snips Queens", kind: "salon", timezone: "America/New_York" }, owner)).json.business;
    const org = (await t.call("POST", "/orgs", { name: "Suds Group", businessIds: [biz.id, second.id] }, owner)).json.org;
    const ops = await t.signIn("ops@suds.test");
    expect((await t.call("GET", B, undefined, ops)).status).toBe(404);
    await t.call("POST", `/orgs/${org.id}/members`, { email: "ops@suds.test", role: "admin" }, owner);
    expect((await t.call("GET", B, undefined, ops)).json.role).toBe("owner");
    expect((await t.call("GET", "/me", undefined, ops)).json.businesses).toHaveLength(2);
    const sum = (await t.call("GET", `/orgs/${org.id}/summary?from=2026-11-30&to=2026-12-06`, undefined, ops)).json;
    expect(sum.locations).toHaveLength(2);
    expect(sum.totals.bookings).toBeGreaterThan(0);
  });

  it("AI receptionist books a groom from a chat (as a request the team confirms)", async () => {
    expect((await t.call("POST", `/public/businesses/${biz.slug}/assistant`, { message: "hi" })).status).toBe(404);
    await t.call("PATCH", B, { settings: { aiReceptionist: true } }, owner);
    const r = await t.call("POST", `/public/businesses/${biz.slug}/assistant`, { message: "Can Pip (18lb) get a full groom Tuesday?" });
    expect(r.status).toBe(200);
    expect(r.json.reply).toMatch(/^Booked! Ref FW-/);
    expect(r.json.outcome).toBe("booked");
    const appt = (await t.call("GET", `${B}/calendar?date=2026-12-01`, undefined, owner)).json.appointments.find((a: any) => a.client?.firstName === "Dana");
    expect(appt).toMatchObject({ status: "requested", source: "booking_link" });
    expect((await t.call("GET", `${B}/ai/conversations`, undefined, owner)).json.conversations[0].outcome).toBe("booked");
  });

  it("suggests the best next times and finds clients to fill gaps", async () => {
    const s = (await t.call("POST", `${B}/ai/suggest`, { clientId: client.id, serviceIds: [svc["Full groom"].id], text: "afternoon next week" }, owner)).json;
    expect(s.understood).toMatchObject({ partOfDay: "afternoon", from: "2026-12-07" });
    expect(s.suggestions.length).toBeGreaterThan(0);
    expect(s.suggestions[0].why).toContain("afternoon");
    const g = (await t.call("GET", `${B}/ai/gaps?date=2026-12-08`, undefined, owner)).json;
    expect(g.gaps.length).toBeGreaterThan(0);
  });
});
