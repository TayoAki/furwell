import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { freshApp } from "./helpers.ts";

// Monday 30 Nov 2026, 9:00 in Austin. The Central area is serviced on Tuesdays.
const at = (iso: string) => new Date(iso);
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, customer: string, lurker: string;
let biz: any, B: string, svc: Record<string, any>;
const ids: Record<string, string> = {};
const run = () => t.call("POST", `${B}/automations/run`, {}, owner).then((r) => r.json.sent);
const sentSince = (n: number) => t.sent.slice(n);
/** Sessions last 30 days; tests jump months ahead. */
const signInAgain = async () => { owner = await t.signIn("owner@fresh.test"); customer = await t.signIn("pat@home.test"); lurker = await t.signIn("sam@home.test"); };

beforeAll(async () => {
  t = await freshApp(at("2026-11-30T15:00:00Z"));
  owner = await t.signIn("owner@fresh.test");
  customer = await t.signIn("pat@home.test");
  lurker = await t.signIn("sam@home.test");
  biz = (await t.call("POST", "/businesses", { name: "Fresh Yards", kind: "scooper", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, owner)).json.business;
  B = `/businesses/${biz.id}`;
  await t.call("PATCH", B, { phone: "+15125550100" }, owner);
  svc = Object.fromEntries((await t.call("GET", `${B}/services`, undefined, owner)).json.services.map((s: any) => [s.name, s]));
  const team = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff;
  await t.call("POST", `${B}/zones`, { name: "Central", weekdays: [2], centerAddress: "100 Congress Ave, Austin", radiusKm: 8, staffId: team[0].id }, owner);
  await t.call("POST", `${B}/billing/connect`, {}, owner);
  // The test runs months past the 14-day trial; growth automations are on the Growth plan.
  await t.call("POST", `${B}/billing/subscribe`, { tier: "growth" }, owner);
});
afterAll(async () => {
  await t.db.pool.end();
});

const visitOn = async (planId: string, day: string) => {
  const cal = (await t.call("GET", `${B}/calendar?date=${day}&days=1`, undefined, owner)).json.appointments;
  return cal.find((a: any) => a.planId === planId);
};
const finish = async (id: string) => {
  await t.call("POST", `${B}/appointments/${id}/on-my-way`, {}, owner);
  return t.call("POST", `${B}/appointments/${id}/complete`, {}, owner);
};

describe("yard plan auto-billing", () => {
  it("charges the card on file when a per-visit plan's visit is done, with a receipt", async () => {
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/plans`, { serviceId: svc["Weekly yard cleanup"].id, dogCount: 2, address: "1 East St, Austin", phone: "+15125550123", firstName: "Pat" }, customer);
    expect(r.status).toBe(201);
    expect(r.json.plan.billing).toBe("per_visit");
    ids.plan = r.json.plan.id;
    expect((await t.call("POST", `/public/me/businesses/${biz.slug}/card/setup`, {}, customer)).status).toBe(200);

    t.setNow(at("2026-12-01T17:00:00Z"));
    const v = await visitOn(ids.plan!, "2026-12-01");
    const n = t.sent.length;
    expect((await finish(v.id)).status).toBe(200);
    const acct = (await t.call("GET", `/public/me/account/${biz.slug}`, undefined, customer)).json;
    expect(acct.invoices[0]).toMatchObject({ status: "paid", autopay: true, total: 2100, paid: 2100 });
    expect(acct.cards[0]).toMatchObject({ brand: "visa", last4: "4242" });
    expect(acct.past[0]).toMatchObject({ paymentStatus: "paid" });
    expect(sentSince(n).some((m) => m.includes("charged $21.00"))).toBe(true);
    // Running the billing pass again never bills the visit twice.
    await run();
    expect((await t.call("GET", `/public/me/account/${biz.slug}`, undefined, customer)).json.invoices).toHaveLength(1);
  });

  it("retries a declined card at 3 and 7 days, and a new card pays it right away", async () => {
    const me = (await t.call("GET", `/public/me/account/${biz.slug}`, undefined, customer)).json;
    const [{ stripe_customer_id: cus }] = (await t.db.execute(sql`select stripe_customer_id from clients where email = 'pat@home.test'`)).rows as any[];
    for (const card of await t.payments.listCards(cus)) await t.payments.detachCard(cus, card.id);
    expect(me.client.paymentFailed).toBe(false);

    t.setNow(at("2026-12-08T17:00:00Z"));
    const n = t.sent.length;
    await finish((await visitOn(ids.plan!, "2026-12-08")).id);
    let inv = (await t.db.execute(sql`select * from invoices where autopay and status = 'open'`)).rows[0] as any;
    expect(inv).toMatchObject({ attempts: 1 });
    expect(String(inv.retry_on).slice(0, 10) >= "2026-12-10").toBe(true);
    expect(sentSince(n).some((m) => m.includes("Your card was declined"))).toBe(true);

    t.setNow(at("2026-12-11T17:00:00Z"));
    await run();
    inv = (await t.db.execute(sql`select * from invoices where id = ${inv.id}`)).rows[0];
    expect(inv.attempts).toBe(2);

    await t.call("POST", `/public/me/businesses/${biz.slug}/card/setup`, {}, customer);
    expect((await t.call("POST", `/public/me/account/${biz.slug}/card/saved`, {}, customer)).json.paid).toBe(1);
    inv = (await t.db.execute(sql`select * from invoices where id = ${inv.id}`)).rows[0];
    expect(inv.status).toBe("paid");
  });

  it("flags the client and tells the team after the third failure", async () => {
    const [{ stripe_customer_id: cus }] = (await t.db.execute(sql`select stripe_customer_id from clients where email = 'pat@home.test'`)).rows as any[];
    for (const card of await t.payments.listCards(cus)) await t.payments.detachCard(cus, card.id);
    t.setNow(at("2026-12-15T17:00:00Z"));
    await finish((await visitOn(ids.plan!, "2026-12-15")).id);
    for (const day of ["2026-12-18", "2026-12-22"]) { t.setNow(at(`${day}T17:00:00Z`)); await run(); }
    const inv = (await t.db.execute(sql`select * from invoices where autopay and status = 'open'`)).rows[0] as any;
    expect(inv).toMatchObject({ attempts: 3, retry_on: null });
    expect((await t.call("GET", `/public/me/account/${biz.slug}`, undefined, customer)).json.client.paymentFailed).toBe(true);
    await t.call("POST", `/public/me/businesses/${biz.slug}/card/setup`, {}, customer);
    await t.call("POST", `/public/me/account/${biz.slug}/card/saved`, {}, customer);
    expect((await t.call("GET", `/public/me/account/${biz.slug}`, undefined, customer)).json.client.paymentFailed).toBe(false);
  });

  it("bills monthly plans once on the 1st for last month's visits", async () => {
    const c = (await t.call("POST", `${B}/clients`, { firstName: "Mo", phone: "+15125550144", address: "100 Congress Ave, Austin" }, owner)).json.client;
    await t.call("POST", `${B}/clients/${c.id}/card/setup`, {}, owner);
    const p = (await t.call("POST", `${B}/plans`, { clientId: c.id, serviceId: svc["Weekly yard cleanup"].id, dogCount: 1, billing: "monthly" }, owner)).json.plan;
    expect(p.billing).toBe("monthly");
    // Mark its December visits done directly (no per-visit charge on a monthly plan).
    await t.db.execute(sql`update appointments set status = 'completed', completed_at = check_in::timestamptz where plan_id = ${p.id} and check_in < '2027-01-01'`);
    const visits = (await t.db.execute(sql`select count(*)::int n from appointments where plan_id = ${p.id} and status = 'completed'`)).rows[0] as any;
    expect(visits.n).toBeGreaterThan(0);
    t.setNow(at("2027-01-01T15:00:00Z"));
    await signInAgain();
    await run();
    await run();
    const invs = (await t.db.execute(sql`select * from invoices where client_id = ${c.id}`)).rows as any[];
    expect(invs).toHaveLength(1);
    expect(invs[0]).toMatchObject({ status: "paid", note: "Yard service for 2026-12" });
    expect(invs[0].appointment_ids).toHaveLength(visits.n);
    const unpaid = (await t.db.execute(sql`select count(*)::int n from appointments where plan_id = ${p.id} and status = 'completed' and payment_status <> 'paid'`)).rows[0] as any;
    expect(unpaid.n).toBe(0);
  });
});

describe("customer portal", () => {
  it("shows the plan, visits and invoices, and saves contact details", async () => {
    const a = (await t.call("GET", `/public/me/account/${biz.slug}`, undefined, customer)).json;
    expect(a.business).toMatchObject({ name: "Fresh Yards", slug: biz.slug });
    expect(a.plans[0]).toMatchObject({ status: "active", billing: "per_visit", pricePerVisit: 2100 });
    expect(a.upcoming.length).toBeGreaterThan(0);
    expect(a.invoices[0].link).toMatch(/^\/i\//);
    expect((await t.call("PATCH", `/public/me/account/${biz.slug}`, { gateCode: "9876", marketingOptIn: true }, customer)).status).toBe(200);
    expect((await t.call("GET", `/public/me/account/${biz.slug}`, undefined, customer)).json.client).toMatchObject({ gateCode: "9876", marketingOptIn: true });
    expect((await t.call("GET", "/public/me/account", undefined, customer)).json.businesses.map((x: any) => x.slug)).toEqual([biz.slug]);
    // Someone who isn't a client sees an empty account, not someone else's.
    expect((await t.call("GET", `/public/me/account/${biz.slug}`, undefined, lurker)).json.client).toBeNull();
    expect((await t.call("GET", `/public/me/account/${biz.slug}`)).status).toBe(401);
  });
});

describe("growth automations", () => {
  it("replies to a new lead instantly and texts the owner", async () => {
    const n = t.sent.length;
    expect((await t.call("POST", `/public/businesses/${biz.slug}/leads`, { name: "Lee Park", phone: "(512) 555-0177", interest: "Weekly for 2 dogs" })).status).toBe(201);
    const out = sentSince(n);
    expect(out.find((m) => m.startsWith("+15125550177|sms|"))).toContain(`/s/${biz.slug}/start`);
    expect(out.find((m) => m.startsWith("+15125550100|sms|"))).toContain("New lead for Fresh Yards: Lee Park");
    const lead = (await t.call("GET", `${B}/leads`, undefined, owner)).json.leads[0];
    expect(lead.status).toBe("contacted");
  });

  it("follows up on an unfinished sign-up after 1 hour and 24 hours, then stops", async () => {
    t.setNow(at("2027-01-02T15:00:00Z"));
    await t.call("POST", `/public/me/businesses/${biz.slug}/draft`, { summary: "weekly yard service", resumePath: `/s/${biz.slug}/start` }, lurker);
    const emails = () => t.sent.filter((m) => m.startsWith("sam@home.test|") && !m.includes("sign-in code"));
    t.setNow(at("2027-01-02T16:30:00Z"));
    await run();
    t.setNow(at("2027-01-02T18:00:00Z"));
    await run();
    expect(emails()).toHaveLength(1);
    expect(emails()[0]).toContain(`https://app.test/s/${biz.slug}/start`);
    t.setNow(at("2027-01-03T17:00:00Z"));
    await run();
    t.setNow(at("2027-01-04T19:00:00Z"));
    await run();
    expect(emails()).toHaveLength(2);
    expect(emails()[1]).toContain("Still interested");
  });

  it("chases unpaid invoices at 3 and 7 days past due", async () => {
    const c = (await t.call("POST", `${B}/clients`, { firstName: "Iva", email: "iva@home.test" }, owner)).json.client;
    await t.call("POST", `${B}/invoices`, { clientId: c.id, dueDate: "2027-01-04", send: false, lines: [{ name: "Spring cleanup", qty: 1, unitPrice: 9000 }] }, owner);
    const mine = () => t.sent.filter((m) => m.startsWith("iva@home.test|") && m.includes("past due"));
    t.setNow(at("2027-01-07T17:00:00Z"));
    await run();
    await run();
    expect(mine()).toHaveLength(1);
    t.setNow(at("2027-01-11T17:00:00Z"));
    await run();
    expect(mine()).toHaveLength(2);
    expect(mine()[1]).toContain("7 days past due");
  });

  it("wins back a cancelled yard client at 30 days, once", async () => {
    t.setNow(at("2027-01-12T17:00:00Z"));
    expect((await t.call("PATCH", `/public/me/plans/${ids.plan}`, { status: "cancelled", reason: "Moving" }, customer)).json.plan).toMatchObject({ status: "cancelled", cancelReason: "Moving" });
    t.setNow(at("2027-02-12T17:00:00Z"));
    await signInAgain();
    const n = t.sent.length;
    await run();
    await run();
    const back = sentSince(n).filter((m) => m.includes("Restart anytime"));
    expect(back).toHaveLength(1);
  });

  it("offers a yard add-on after a visit and reports it", async () => {
    const addon = (await t.call("POST", `${B}/services`, { careType: "scoop", name: "Yard deodorizer", price: { small: 1500, medium: 1500, large: 1500, giant: 1500 }, isAddon: true }, owner)).json.service;
    const rules = (await t.call("GET", `${B}/cross-sells`, undefined, owner)).json.rules;
    const scoop = rules.find((r: any) => r.rule === "scoop_addon");
    expect(scoop).toMatchObject({ available: true, enabled: false, service: { id: addon.id } });
    expect(rules.find((r: any) => r.rule === "groom_to_daycare")).toBeUndefined();
    expect((await t.call("PATCH", B, { settings: { crossSells: { scoop_addon: { enabled: true } } } }, owner)).status).toBe(200);

    const c = (await t.call("POST", `${B}/clients`, { firstName: "Ana", email: "ana@home.test", address: "1 East St, Austin" }, owner)).json.client;
    const p = (await t.call("POST", `${B}/plans`, { clientId: c.id, serviceId: svc["Weekly yard cleanup"].id, dogCount: 1, billing: "manual" }, owner)).json.plan;
    const v = (await t.db.execute(sql`select id, check_in from appointments where plan_id = ${p.id} order by check_in limit 1`)).rows[0] as any;
    t.setNow(at(`${String(v.check_in instanceof Date ? v.check_in.toISOString() : v.check_in).slice(0, 10)}T17:00:00Z`));
    await finish(v.id);
    await run();
    await run();
    const offers = t.sent.filter((m) => m.startsWith("ana@home.test|") && m.includes("Yard deodorizer"));
    expect(offers).toHaveLength(1);
    expect(offers[0]).toContain(`/account/${biz.slug}?addon=${addon.id}`);
    const after = (await t.call("GET", `${B}/cross-sells`, undefined, owner)).json.rules.find((r: any) => r.rule === "scoop_addon");
    expect(after.stats).toMatchObject({ sent: 1, booked: 0 });
  });

  it("lets a customer add the add-on to their next yard visit from their account", async () => {
    await signInAgain();
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/plans`, { serviceId: svc["Weekly yard cleanup"].id, dogCount: 1, address: "1 East St, Austin", firstName: "Sam" }, lurker);
    expect(r.status).toBe(201);
    const acct = (await t.call("GET", `/public/me/account/${biz.slug}`, undefined, lurker)).json;
    expect(acct.addons.map((x: any) => x.name)).toEqual(["Yard deodorizer"]);
    const before = acct.upcoming[0].subtotal;
    const add = await t.call("POST", `/public/me/account/${biz.slug}/addons`, { serviceId: acct.addons[0].id }, lurker);
    expect(add.status).toBe(201);
    expect((await t.call("POST", `/public/me/account/${biz.slug}/addons`, { serviceId: acct.addons[0].id }, lurker)).json.already).toBe(true);
    const next = (await t.call("GET", `/public/me/account/${biz.slug}`, undefined, lurker)).json.upcoming[0];
    expect(next.subtotal).toBe(before + 1500);
    expect(next.services).toContain("Yard deodorizer");
    expect((await t.call("POST", `/public/me/account/${biz.slug}/addons`, { serviceId: svc["Weekly yard cleanup"].id }, lurker)).status).toBe(400);
  });
});

describe("missed-call text-back", () => {
  const form = async (path: string, f: Record<string, string>) => (await t.app.request(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(f).toString() })).text();

  it("rings the owner, and texts the caller back once when nobody answers", async () => {
    expect((await t.call("PATCH", B, { twilioNumber: "+15125550199", forwardTo: "(512) 555-0111" }, owner)).status).toBe(200);
    const ring = await form("/webhooks/twilio/voice", { To: "+15125550199", From: "+15125550777" });
    expect(ring).toContain("<Dial");
    expect(ring).toContain("<Number>+15125550111</Number>");
    const n = t.sent.length;
    const done = await form("/webhooks/twilio/voice/done", { To: "+15125550199", From: "+15125550777", DialCallStatus: "no-answer" });
    expect(done).toContain("We just sent you a text");
    await form("/webhooks/twilio/voice/done", { To: "+15125550199", From: "+15125550777", DialCallStatus: "busy" });
    const texts = sentSince(n).filter((m) => m.startsWith("+15125550777|sms|"));
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Sorry we missed your call at Fresh Yards");
    const lead = (await t.call("GET", `${B}/leads`, undefined, owner)).json.leads.find((l: any) => l.phone === "+15125550777");
    expect(lead).toMatchObject({ source: "phone", interest: "Missed call" });
    expect(await form("/webhooks/twilio/voice/done", { To: "+15125550199", From: "+15125550777", DialCallStatus: "completed" })).toContain("<Hangup/>");
    expect(await form("/webhooks/twilio/voice", { To: "+15125559999", From: "+15125550777" })).toContain("isn't in service");
  });
});
