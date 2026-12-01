import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ai } from "../src/lib/ai.ts";
import { freshApp } from "./helpers.ts";

const NOW = new Date("2026-11-30T15:00:00Z"); // Mon 9:00 Austin
let aiReply = "";
const fakeAi: Ai = { async create() { return { stop_reason: "end_turn", content: [{ type: "text", text: aiReply }] }; } };
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, customer: string, biz: any, B: string, svc: Record<string, any>;

beforeAll(async () => {
  t = await freshApp(NOW, { ai: fakeAi });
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
});
