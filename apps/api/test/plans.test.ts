import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { Ai } from "../src/lib/ai.ts";
import { processingFee } from "../src/lib/payments.ts";
import { planOf, PLANS } from "../src/lib/plans.ts";
import { freshApp } from "./helpers.ts";

const speeds: (string | undefined)[] = [];
const ai: Ai = { async create(req) { speeds.push(req.speed); return { stop_reason: "end_turn", content: [{ type: "text", text: "Hi." }] }; } };
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, B: string, bid: string, client: any;
const setTier = (tier: string) => t.call("POST", `${B}/billing/subscribe`, { tier }, owner);
const usage = (meter: string, count: number) => t.db.execute(sql`insert into usage_counters (business_id, month, meter, count) values (${bid}, '2026-11', ${meter}, ${count}) on conflict (business_id, month, meter) do update set count = ${count}`);

beforeAll(async () => {
  t = await freshApp(new Date("2026-11-30T15:00:00Z"), { ai });
  owner = await t.signIn("owner@tiers.test");
  const biz = (await t.call("POST", "/businesses", { name: "Tier Test Grooming", kind: "salon", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, owner)).json.business;
  bid = biz.id;
  B = `/businesses/${bid}`;
  client = (await t.call("POST", `${B}/clients`, { firstName: "Ana", phone: "+15125550123", email: "ana@home.test" }, owner)).json.client;
});
afterAll(async () => { await t.db.pool.end(); });

describe("plans", () => {
  it("starts on the trial with Pro features and small limits, then falls to Starter when the trial ends", async () => {
    const p = (await t.call("GET", `${B}/billing/plan`, undefined, owner)).json;
    expect(p.plan).toMatchObject({ key: "trial" });
    expect(p.usage.find((u: any) => u.meter === "sms")).toMatchObject({ used: 0, limit: PLANS.trial.limits.sms });
    expect(p.plans.map((x: any) => [x.key, x.price])).toEqual([["starter", 4900], ["growth", 9900], ["pro", 14900]]);
    expect(planOf({ plan: "trial", subscriptionStatus: "trialing", trialEndsAt: new Date("2026-01-01") }).key).toBe("starter");
    expect(planOf({ plan: "pro", subscriptionStatus: "canceled" }).key).toBe("starter");
    expect((await t.call("GET", "/public/plans")).json.plans).toHaveLength(3);
  });

  it("locks Growth and Pro features on Starter, and unlocks them on upgrade", async () => {
    expect((await setTier("starter")).json.plan).toBe("starter");
    const gated = async () => ({
      campaign: (await t.call("POST", `${B}/campaigns`, { name: "Hi", body: "Hello {firstName}", channel: "sms", segment: {} }, owner)).json.code,
      membership: (await t.call("POST", `${B}/membership-plans`, { name: "Club", monthlyPrice: 2900, discountPct: 10 }, owner)).json.code,
      domain: (await t.call("POST", `${B}/site/domains`, { domain: "tiertest.com" }, owner)).json.code,
      token: (await t.call("POST", `${B}/api-tokens`, { name: "Zapier", scope: "read" }, owner)).json.code,
      gusto: (await t.app.request(`${B}/exports/payroll.csv?from=2026-11-01&to=2026-11-30&format=gusto`, { headers: { authorization: `Bearer ${owner}` } })).status,
    });
    expect(await gated()).toEqual({ campaign: "upgrade_required", membership: "upgrade_required", domain: "upgrade_required", token: "upgrade_required", gusto: 402 });
    const msg = (await t.call("POST", `${B}/api-tokens`, { name: "Zapier", scope: "read" }, owner)).json.message;
    expect(msg).toContain("Pro plan");

    await setTier("growth");
    const g = await gated();
    expect(g.campaign).not.toBe("upgrade_required");
    expect(g.membership).not.toBe("upgrade_required");
    expect(g.gusto).toBe(200);
    expect(g.token).toBe("upgrade_required");
    await setTier("pro");
    expect((await t.call("POST", `${B}/api-tokens`, { name: "Zapier", scope: "read" }, owner)).status).toBe(201);
  });

  it("caps team size on Starter", async () => {
    await setTier("starter");
    const team = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff.length;
    for (let i = team; i < PLANS.starter.staff!; i++) expect((await t.call("POST", `${B}/staff`, { name: `Groomer ${i}` }, owner)).status).toBe(201);
    const over = await t.call("POST", `${B}/staff`, { name: "One too many" }, owner);
    expect(over.status).toBe(402);
    expect(over.json.message).toContain("Growth");
  });

  it("switches texts to email past the monthly limit and tells the owner", async () => {
    await usage("sms", PLANS.starter.limits.sms! - 1);
    const n = t.sent.length;
    await t.call("POST", `${B}/clients/${client.id}/messages`, { body: "First" }, owner);
    await t.call("POST", `${B}/clients/${client.id}/messages`, { body: "Second" }, owner);
    const out = t.sent.slice(n);
    expect(out[0]).toBe("+15125550123|sms|First");
    expect(out.find((m) => m.includes("Second"))).toMatch(/^ana@home\.test\|/);
    const p = (await t.call("GET", `${B}/billing/plan`, undefined, owner)).json;
    expect(p.usage.find((u: any) => u.meter === "sms")).toMatchObject({ used: PLANS.starter.limits.sms, limit: PLANS.starter.limits.sms });
  });

  it("pauses the assistant at the AI limit", async () => {
    await usage("ai", PLANS.starter.limits.ai!);
    const r = await t.call("POST", `${B}/assistant/chat`, { message: "What's on today?" }, owner);
    expect(r.status).toBe(429);
    expect(r.json.code).toBe("ai_limit");
    await setTier("growth");
    expect((await t.call("POST", `${B}/assistant/chat`, { message: "What's on today?" }, owner)).status).toBe(200);
    // Runs on the small model unless AI_OWNER_CHAT=smart (the margins assume it).
    expect(speeds.at(-1)).toBe("fast");
  });
});

describe("margins", () => {
  // Same cost model as the comment in lib/plans.ts: typical = half of each limit.
  const cost = (key: "starter" | "growth" | "pro" | "baker", share: number) => {
    const p = PLANS[key];
    // Bakers: Connect is paid for by the 0.5% card fee, there's no own number, and hosting is the small tier.
    const fixed = key === "baker" ? p.price * 0.036 / 100 + 0.3 + 2
      : p.price * 0.036 / 100 + 0.3 + 3 + (key === "starter" ? 2 : key === "growth" ? 2.5 : 3) + (key === "starter" ? 0 : 4.3);
    return fixed + share * (p.limits.sms! * 0.0144 + p.limits.ai! * 0.01);
  };
  it.each(["starter", "growth", "pro", "baker"] as const)("%s keeps 80% at typical use and 70% with every limit used", (key) => {
    const price = PLANS[key].price / 100;
    expect(1 - cost(key, 0.5) / price).toBeGreaterThanOrEqual(0.8);
    expect(1 - cost(key, 1) / price).toBeGreaterThanOrEqual(0.7);
  });
});

describe("card fees", () => {
  it("takes Stripe's fee from the business's share, not the platform's", () => {
    expect(processingFee(10_000, "online", {})).toBe(345); // 2.9% + 0.25% payout + 30¢
    expect(processingFee(10_000, "in_person", {})).toBe(300); // 2.7% + 0.25% + 5¢
    expect(processingFee(10_000, "online", { PAYMENTS_MARKUP_PCT: "0.5" })).toBe(395);
  });
});
