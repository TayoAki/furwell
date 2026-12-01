import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ai } from "../src/lib/ai.ts";
import { fakeDomains } from "../src/lib/domains.ts";
import { freshApp } from "./helpers.ts";

const NOW = new Date("2026-11-30T15:00:00Z"); // Mon 9:00 Austin
let aiReply = "";
const fakeAi: Ai = { async create() { return { stop_reason: "end_turn", content: [{ type: "text", text: aiReply }] }; } };
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, customer: string, biz: any, B: string, svc: Record<string, any>;
const domains = fakeDomains();

beforeAll(async () => {
  t = await freshApp(NOW, { ai: fakeAi, domains });
  owner = await t.signIn("owner@poopfree.test");
  customer = await t.signIn("newyard@home.test");
  biz = (await t.call("POST", "/businesses", { name: "Poop Patrol ATX", kind: "scooper", timezone: "America/Chicago", address: "100 Congress Ave, Austin", city: "Austin" }, owner)).json.business;
  B = `/businesses/${biz.id}`;
  svc = Object.fromEntries((await t.call("GET", `${B}/services`, undefined, owner)).json.services.map((s: any) => [s.name, s]));
  const team = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff;
  await t.call("POST", `${B}/zones`, { name: "Central", weekdays: [2], centerAddress: "100 Congress Ave, Austin", radiusKm: 8, staffId: team[0].id }, owner);
  await t.call("PATCH", B, { settings: { aiInstructions: "secret house rules", aiAutonomy: "act" } }, owner);
});
afterAll(async () => { await t.db.pool.end(); });

describe("instant website", () => {
  it("is live the moment a business signs up, written from its own data", async () => {
    const r = await t.call("GET", `/public/sites/${biz.slug}`);
    expect(r.status).toBe(200);
    expect(r.json.site).toMatchObject({ published: true, focus: "scoop", brandColor: "#2f7d4f", showPricing: true });
    expect(r.json.site.headline).toContain("Austin");
    expect(r.json.site.faq.length).toBeGreaterThanOrEqual(4);
    expect(r.json.business).toMatchObject({ name: "Poop Patrol ATX", careTypes: ["scoop"], address: null });
    expect(r.json.services.some((s: any) => s.name === "Weekly yard cleanup" && s.frequency === "weekly")).toBe(true);
    expect(r.json.serviceArea[0]).toMatchObject({ name: "Central", weekdays: [2] });
    expect(JSON.stringify(r.json)).not.toContain("secret house rules");
  });

  it("never exposes private AI settings on the public booking page or marketplace", async () => {
    await t.call("PATCH", B, { listed: true }, owner);
    const page = await t.call("GET", `/public/businesses/${biz.slug}`);
    expect(page.json.business.settings.aiInstructions).toBeUndefined();
    expect(page.json.business.settings.aiAutonomy).toBeUndefined();
    expect(page.json.business.settings.minLeadMin).toBeDefined();
    const list = await t.call("GET", "/public/businesses?q=Poop");
    expect(JSON.stringify(list.json)).not.toContain("secret house rules");
  });

  it("lets the owner edit, reset, regenerate with AI and unpublish", async () => {
    const ed = await t.call("PATCH", `${B}/site`, { headline: "Austin's friendliest scoopers", brandColor: "#123456", faq: [{ q: "Do you scoop in the rain?", a: "Light rain yes; storms we reschedule." }] }, owner);
    expect(ed.json.site).toMatchObject({ headline: "Austin's friendliest scoopers", brandColor: "#123456" });
    expect(ed.json.url).toBe(`https://app.test/s/${biz.slug}`);
    expect((await t.call("PATCH", `${B}/site`, { brandColor: "red" }, owner)).status).toBe(400);
    expect((await t.call("GET", `/public/sites/${biz.slug}`)).json.site.faq).toHaveLength(1);

    aiReply = 'Sure! {"headline":"Poop-free yards across Austin","subhead":"Weekly scooping, no contracts.","about":"Local and friendly.","faq":[{"q":"Do I need to be home?","a":"No."},{"q":"","a":"dropped"}]}';
    const gen = (await t.call("POST", `${B}/site/generate`, {}, owner)).json.site;
    expect(gen).toMatchObject({ headline: "Poop-free yards across Austin", subhead: "Weekly scooping, no contracts.", brandColor: "#123456" });
    expect(gen.faq).toEqual([{ q: "Do I need to be home?", a: "No." }]);
    expect(gen.generatedAt).toBeTruthy();

    const reset = (await t.call("POST", `${B}/site/reset`, {}, owner)).json.site;
    expect(reset.headline).toContain("poop-free yard in Austin");
    expect(reset.brandColor).toBe("#123456");

    await t.call("PATCH", `${B}/site`, { published: false }, owner);
    expect((await t.call("GET", `/public/sites/${biz.slug}`)).status).toBe(404);
    expect((await t.call("GET", `/public/sites/${biz.slug}?preview=1`)).status).toBe(200);
    await t.call("PATCH", `${B}/site`, { published: true }, owner);
    expect((await t.call("GET", `/public/sites/nope-not-here`)).status).toBe(404);
  });

  it("onboards a new yard client from the site: dogs, yard details, first visit", async () => {
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/plans`, {
      serviceId: svc["Weekly yard cleanup"].id, dogCount: 2, address: "100 Congress Ave, Austin", gateCode: "1234",
      dogNames: ["Moose", "Pickles"], yard: { gate: "side", dogsOut: "sometimes", areas: ["back", "dog_run"], disposal: "trash_bin" },
      accessNotes: "Blue gate", firstName: "Jamie", lastName: "Ray", phone: "+15125550123", marketingOptIn: true,
    }, customer);
    expect(r.json.message ?? "").toBe("");
    expect(r.status).toBe(201);
    expect(r.json.firstVisit).toBe("2026-12-01");
    const clients = (await t.call("GET", `${B}/clients?q=Jamie`, undefined, owner)).json.clients;
    const file = (await t.call("GET", `${B}/clients/${clients[0].id}`, undefined, owner)).json;
    expect(file.client).toMatchObject({ gateCode: "1234", marketingOptIn: true, phone: "+15125550123" });
    expect(file.client.accessNotes).toBe("Gate: side of the house. Dogs are sometimes out in the yard. Clean: back yard, dog run. Leave bagged waste in the trash bin.\nBlue gate");
    expect(file.pets.map((p: any) => p.name).sort()).toEqual(["Moose", "Pickles"]);
  });

  it("writes the right template for a grooming business", async () => {
    const o = await t.signIn("groomer@site.test");
    const g = (await t.call("POST", "/businesses", { name: "Shear Joy", kind: "salon", careTypes: ["grooming"], timezone: "America/New_York", city: "Raleigh" }, o)).json.business;
    const s = (await t.call("GET", `/public/sites/${g.slug}`)).json.site;
    expect(s).toMatchObject({ focus: "grooming", brandColor: "#5b4bdb" });
    expect(s.headline).toContain("Raleigh");
  });

  it("connects the business's own domain: DNS records, verification, routing and CORS", async () => {
    expect((await t.call("POST", `${B}/site/domains`, { domain: "not a domain" }, owner)).json.code).toBe("bad_domain");
    expect((await t.call("POST", `${B}/site/domains`, { domain: "foo.up.railway.app" }, owner)).json.code).toBe("bad_domain");
    const add = await t.call("POST", `${B}/site/domains`, { domain: "https://WWW.PoopPatrolATX.com/" }, owner);
    expect(add.status).toBe(201);
    expect(add.json.domain).toMatchObject({ domain: "www.pooppatrolatx.com", status: "pending" });
    expect(add.json.domain.records.map((r: any) => r.type)).toEqual(["CNAME", "TXT"]);
    expect((await t.call("POST", `${B}/site/domains`, { domain: "www.pooppatrolatx.com" }, owner)).status).toBe(409);
    expect((await t.call("GET", "/public/domains/resolve?host=www.pooppatrolatx.com")).status).toBe(404);

    domains.verify("www.pooppatrolatx.com");
    const before = t.sent.length;
    const chk = (await t.call("POST", `${B}/site/domains/${add.json.domain.id}/check`, {}, owner)).json.domain;
    expect(chk.status).toBe("active");
    expect(t.sent.slice(before).some((m) => m.includes("www.pooppatrolatx.com is live"))).toBe(true);
    expect((await t.call("GET", "/public/domains/resolve?host=www.pooppatrolatx.com:443")).json.slug).toBe(biz.slug);
    expect((await t.call("GET", `${B}/site`, undefined, owner)).json.url).toBe("https://www.pooppatrolatx.com");

    const prev = process.env.CORS_ORIGINS;
    process.env.CORS_ORIGINS = "https://app.test";
    const pre = (origin: string) => t.app.request(`/public/sites/${biz.slug}`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET" } });
    expect((await pre("https://www.pooppatrolatx.com")).headers.get("access-control-allow-origin")).toBe("https://www.pooppatrolatx.com");
    expect((await pre("https://evil.example.com")).headers.get("access-control-allow-origin")).toBeNull();
    process.env.CORS_ORIGINS = prev;

    expect((await t.call("DELETE", `${B}/site/domains/${add.json.domain.id}`, undefined, owner)).json.ok).toBe(true);
    expect((await t.call("GET", "/public/domains/resolve?host=www.pooppatrolatx.com")).status).toBe(404);
  });

  it("counts visits, ZIP checks, sign-up steps and sources without cookies or personal data", async () => {
    const send = (session: string, events: any[]) => t.call("POST", `/public/sites/${biz.slug}/events`, { session, events });
    expect((await send("aaaa1111", [{ type: "view", path: "/", referrer: "https://www.google.com/search?q=pooper+scooper+austin", device: "mobile" }])).status).toBe(204);
    await send("aaaa1111", [{ type: "zip_served", path: "/" }, { type: "step", step: 1, path: "/start" }, { type: "step", step: 2 }, { type: "signup" }]);
    await send("bbbb2222", [{ type: "view", path: "/", utm: { source: "facebook", medium: "paid", campaign: "spring" }, device: "desktop" }, { type: "zip_unserved" }, { type: "lead" }]);
    await send("cccc3333", [{ type: "view", path: "/" }, { type: "step", step: 1 }]);
    expect((await send("BAD!", [{ type: "view" }])).status).toBe(400);
    expect((await send("dddd4444", [{ type: "hack" }])).status).toBe(400);
    const a = (await t.call("GET", `${B}/site/analytics?days=30`, undefined, owner)).json;
    expect(a).toMatchObject({ visitors: 3, views: 3, served: 1, unserved: 1, started: 2, signups: 1, leads: 1, conversion: 33.3 });
    expect(a.steps).toEqual([{ step: 1, sessions: 2 }, { step: 2, sessions: 1 }]);
    expect(a.sources).toEqual(expect.arrayContaining([{ source: "google.com", visitors: 1 }, { source: "facebook", visitors: 1 }, { source: "Direct", visitors: 1 }]));
    expect(a.daily[0]).toMatchObject({ visitors: 3, signups: 1 });
    const stored = await t.db.pool.query("select referrer from site_events where session = 'aaaa1111' and type = 'view'");
    expect(stored.rows[0].referrer).toBe("google.com");
  });

  it("accepts only well-formed Google Analytics and Meta Pixel IDs", async () => {
    expect((await t.call("PATCH", `${B}/site`, { ga4Id: "G-ABC123XYZ", metaPixelId: "123456789012345" }, owner)).json.site).toMatchObject({ ga4Id: "G-ABC123XYZ", metaPixelId: "123456789012345" });
    expect((await t.call("PATCH", `${B}/site`, { ga4Id: "G-1');alert(1)//" }, owner)).status).toBe(400);
    expect((await t.call("PATCH", `${B}/site`, { metaPixelId: "abc" }, owner)).status).toBe(400);
    expect((await t.call("GET", `/public/sites/${biz.slug}`)).json.site.ga4Id).toBe("G-ABC123XYZ");
  });
});
