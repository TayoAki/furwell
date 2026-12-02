import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ai } from "../src/lib/ai.ts";
import { INDUSTRIES } from "@furwell/core";
import { freshApp } from "./helpers.ts";

const systems: string[] = [];
const ai: Ai = { async create(req) { systems.push(req.system); return { stop_reason: "end_turn", content: [{ type: "text", text: "Hi." }] }; } };
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, customer: string;

beforeAll(async () => {
  t = await freshApp(new Date("2026-11-30T15:00:00Z"), { ai });
  owner = await t.signIn("owner@greenblades.test");
  customer = await t.signIn("lee@home.test");
});
afterAll(async () => { await t.db.pool.end(); });

describe("lawn care", () => {
  let biz: any, B: string;
  it("only allows the kinds a lawn company can be", async () => {
    const bad = await t.call("POST", "/businesses", { name: "Green Blades", industry: "lawn", kind: "salon", timezone: "America/Chicago" }, owner);
    expect(bad.status).toBe(400);
    expect(bad.json.message).toContain("Lawn care company");
  });

  it("starts with lawn services, lawn website copy and a lawn crew", async () => {
    biz = (await t.call("POST", "/businesses", { name: "Green Blades", industry: "lawn", kind: "scooper", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, owner)).json.business;
    B = `/businesses/${biz.id}`;
    expect(biz).toMatchObject({ industry: "lawn", careTypes: ["scoop"] });
    const svc = (await t.call("GET", `${B}/services`, undefined, owner)).json.services.map((s: any) => s.name);
    expect(svc).toEqual(INDUSTRIES.lawn.starter.scoop!.map((s) => s.name));
    const team = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff;
    expect(team[0].title).toBe("Owner & crew member");
    const site = (await t.call("GET", `/public/sites/${biz.slug}`)).json;
    expect(site.business.industry).toBe("lawn");
    expect(site.site.headline).toContain("lawn");
    expect(JSON.stringify(site.site)).not.toMatch(/\bdogs?\b|poop/i);
  });

  it("prices a plan by lawn size and saves the sign-up answers for the crew", async () => {
    const team = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff;
    await t.call("POST", `${B}/zones`, { name: "Central", weekdays: [2], centerAddress: "100 Congress Ave, Austin", radiusKm: 8, staffId: team[0].id }, owner);
    const weekly = (await t.call("GET", `/public/businesses/${biz.slug}`)).json.services.find((s: any) => s.name === "Weekly mowing");
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/plans`, {
      serviceId: weekly.id, dogCount: 3, address: "1 East St, Austin", phone: "+15125550123", firstName: "Lee",
      details: { gate: "side", pets: "yes", areas: ["front", "back"], notes: "Watch the sprinkler by the drive." },
    }, customer);
    expect(r.status).toBe(201);
    expect(r.json.plan.pricePerVisit).toBe(INDUSTRIES.lawn.starter.scoop![0]!.price.large);
    const cl = (await t.call("GET", `${B}/clients`, undefined, owner)).json.clients[0];
    expect(cl.accessNotes).toContain("How do we get to the back: Side gate.");
    expect(cl.accessNotes).toContain("Any pets in the yard: Yes, they may be out.");
    expect(cl.accessNotes).toContain("Which areas: Front, Back.");
    expect(cl.accessNotes).toContain("Anything we should know: Watch the sprinkler by the drive.");

    t.setNow(new Date("2026-12-01T17:00:00Z"));
    const cal = (await t.call("GET", `${B}/calendar?date=2026-12-01&days=1`, undefined, owner)).json.appointments;
    const v = cal.find((a: any) => a.planId === r.json.plan.id);
    const n = t.sent.length;
    await t.call("POST", `${B}/appointments/${v.id}/on-my-way`, {}, owner);
    await t.call("POST", `${B}/appointments/${v.id}/complete`, {}, owner);
    const out = t.sent.slice(n);
    expect(out.some((m) => m.includes("is on the way for your lawn"))).toBe(true);
    expect(out.some((m) => m.includes("Green Blades: your lawn is done."))).toBe(true);
    expect(out.join(" ")).not.toMatch(/yard is all clean|gate is closed/);
  });

  it("tells the assistant what the words mean for this trade", async () => {
    await t.call("POST", `${B}/assistant/chat`, { message: "What's on today?" }, owner);
    expect(systems.at(-1)).toContain("a lawn care company");
    expect(systems.at(-1)).toContain('"scoop" means Lawn care');
  });
});

describe("auto detailing", () => {
  it("runs on the appointment engine with vehicle sizes", async () => {
    const o = await t.signIn("owner@shine.test");
    const biz = (await t.call("POST", "/businesses", { name: "Shine Mobile Detailing", industry: "detailing", kind: "mobile", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, o)).json.business;
    expect(biz.careTypes).toEqual(["grooming"]);
    const svc = (await t.call("GET", `/businesses/${biz.id}/services`, undefined, o)).json.services;
    expect(svc.find((s: any) => s.name === "Full detail").price).toEqual(INDUSTRIES.detailing.starter.grooming![2]!.price);
    const site = (await t.call("GET", `/public/sites/${biz.slug}`)).json.site;
    expect(site.headline).toContain("Showroom shine");
    expect(site.brandColor).toBe(INDUSTRIES.detailing.appointment!.site.color);
  });
});

describe("auto detailing bookings", () => {
  it("books a vehicle by size and kind, with no weight", async () => {
    const o = await t.signIn("owner@gleam.test");
    const biz = (await t.call("POST", "/businesses", { name: "Gleam Detail Shop", industry: "detailing", kind: "salon", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, o)).json.business;
    const full = (await t.call("GET", `/businesses/${biz.id}/services`, undefined, o)).json.services.find((s: any) => s.name === "Full detail");
    const slots = (await t.call("GET", `/public/businesses/${biz.slug}/availability?careType=grooming&date=2026-12-02&serviceIds=${full.id}&sizes=large`)).json.slots;
    expect(slots.length).toBeGreaterThan(0);
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/bookings`, { careType: "grooming", serviceIds: [full.id], newPets: [{ name: "Honda CR-V", breed: "Honda CR-V", species: "suv", size: "large" }], start: slots[0].start }, customer);
    expect(r.status).toBe(201);
    const pets = (await t.call("GET", `/public/me/businesses/${biz.slug}/pets`, undefined, customer)).json.pets;
    expect(pets[0]).toMatchObject({ name: "Honda CR-V", size: "large" });
    const cal = (await t.call("GET", `/businesses/${biz.id}/calendar?date=2026-12-02&days=1`, undefined, o)).json.appointments;
    expect(r.json.appointment).toMatchObject({ subtotal: full.price.large });
  });
});

describe("marketplace", () => {
  it("keeps each trade in its own marketplace", async () => {
    const o = await t.signIn("owner@pets.test");
    const pet = (await t.call("POST", "/businesses", { name: "Happy Tails", kind: "salon", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, o)).json.business;
    expect(pet.industry).toBe("pets");
    await t.call("PATCH", `/businesses/${pet.id}`, { listed: true }, o);
    const lawn = (await t.call("GET", "/me", undefined, owner)).json.businesses.find((b: any) => b.name === "Green Blades");
    await t.call("PATCH", `/businesses/${lawn.id}`, { listed: true }, owner);
    const list = async (q = "") => (await t.call("GET", `/public/businesses${q}`)).json.businesses.map((b: any) => b.name);
    expect(await list()).toContain("Happy Tails");
    expect(await list()).not.toContain("Green Blades");
    expect(await list("?industry=lawn")).toEqual(["Green Blades"]);
  });
});
