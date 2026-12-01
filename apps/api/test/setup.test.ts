import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakePhones } from "../src/lib/twilio.ts";
import { freshApp } from "./helpers.ts";

const phones = fakePhones();
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, B: string;
const smsFrom: string[] = [];

beforeAll(async () => {
  t = await freshApp(new Date("2026-11-30T15:00:00Z"), {
    phones,
    notify: { live: { email: true, sms: false, smsAccount: true }, email: async () => {}, sms: async (to, text, from) => { smsFrom.push(`${from ?? "none"}>${to}|${text}`); } },
  });
  owner = await t.signIn("owner@phones.test");
  const biz = (await t.call("POST", "/businesses", { name: "Ring Ring Grooming", kind: "salon", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, owner)).json.business;
  B = `/businesses/${biz.id}`;
  await t.call("PATCH", B, { phone: "(512) 555-0100" }, owner);
});
afterAll(async () => { await t.db.pool.end(); });

describe("phone numbers", () => {
  it("finds local numbers, buys one wired to Furwell's webhooks, and releases it", async () => {
    expect((await t.call("GET", `${B}/phone-number`, undefined, owner)).json).toMatchObject({ available: true, number: null });
    const found = (await t.call("GET", `${B}/phone-number/search`, undefined, owner)).json.numbers;
    expect(found[0].phoneNumber).toMatch(/^\+1512/);
    const buy = await t.call("POST", `${B}/phone-number`, { phoneNumber: found[0].phoneNumber }, owner);
    expect(buy.status).toBe(201);
    expect(buy.json).toMatchObject({ number: found[0].phoneNumber, forwardTo: "(512) 555-0100" });
    const [owned] = [...phones.owned.values()];
    expect(owned!.hooks).toEqual({ sms: "https://api.test/webhooks/twilio", voice: "https://api.test/webhooks/twilio/voice" });
    expect((await t.call("POST", `${B}/phone-number`, { phoneNumber: found[1].phoneNumber }, owner)).status).toBe(409);

    // With only Twilio keys (no default sender), texts go out from the business's own number.
    const c = (await t.call("POST", `${B}/clients`, { firstName: "Kim", phone: "+15125550190" }, owner)).json.client;
    expect((await t.call("POST", `${B}/clients/${c.id}/messages`, { body: "Hi Kim!" }, owner)).status).toBeLessThan(300);
    expect(smsFrom.at(-1)).toBe(`${found[0].phoneNumber}>+15125550190|Hi Kim!`);

    expect((await t.call("DELETE", `${B}/phone-number`, undefined, owner)).status).toBe(200);
    expect(phones.owned.size).toBe(0);
    expect((await t.call("GET", `${B}/phone-number`, undefined, owner)).json.number).toBeNull();
  });
});

describe("setup", () => {
  it("reports which keys are in, without exposing any", async () => {
    const r = (await t.call("POST", "/setup/run", {}, owner)).json.checks;
    expect(r.find((x: any) => x.id === "stripe")).toMatchObject({ state: "missing", keys: ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY"] });
    expect(r.find((x: any) => x.id === "twilio")).toMatchObject({ state: "action" });
    expect(JSON.stringify(r)).not.toMatch(/sk_|AC[0-9a-f]{32}/);
    expect((await t.call("GET", "/setup/status")).status).toBe(401);
    expect((await t.call("GET", "/public/config")).json).toEqual({ stripePublishableKey: null, mapboxToken: null });
  });
});
