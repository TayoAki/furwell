import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { Ai } from "../src/lib/ai.ts";
import { openAiAi } from "../src/lib/ai.ts";
import { PACKS, PLANS } from "../src/lib/plans.ts";
import { decryptSecret, encryptSecret } from "../src/lib/secrets.ts";
import { freshApp } from "./helpers.ts";

process.env.SECRETS_KEY = "test-secrets-key-0123456789abcdef";
const platformCalls: number[] = [];
const ownCalls: string[] = [];
let ownKeyWorks = true;
const platform: Ai = { async create() { platformCalls.push(1); return { stop_reason: "end_turn", content: [{ type: "text", text: "From Furwell." }] }; } };
const byoAi = (provider: string, key: string, model: string): Ai => ({
  async create() {
    if (key === "sk-bad-key-000" || !ownKeyWorks) throw new Error("401 invalid api key sk-bad-key-000");
    ownCalls.push(`${provider}:${model}`);
    return { stop_reason: "end_turn", content: [{ type: "text", text: "From your key." }] };
  },
});
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, B: string, bid: string;
const usage = (meter: string, count: number) => t.db.execute(sql`insert into usage_counters (business_id, month, meter, count) values (${bid}, '2026-11', ${meter}, ${count}) on conflict (business_id, month, meter) do update set count = ${count}`);
const chat = () => t.call("POST", `${B}/assistant/chat`, { message: "What's on today?" }, owner);

beforeAll(async () => {
  t = await freshApp(new Date("2026-11-30T15:00:00Z"), { ai: platform, byoAi });
  owner = await t.signIn("owner@packs.test");
  const biz = (await t.call("POST", "/businesses", { name: "Pack Test Grooming", kind: "salon", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, owner)).json.business;
  bid = biz.id;
  B = `/businesses/${bid}`;
  await t.call("POST", `${B}/billing/subscribe`, { tier: "starter" }, owner);
});
afterAll(async () => { await t.db.pool.end(); });

describe("usage packs", () => {
  it("keeps working past the monthly limit on bought credits, which don't expire", async () => {
    await usage("ai", PLANS.starter.limits.ai!);
    expect((await chat()).status).toBe(429);
    const buy = await t.call("POST", `${B}/billing/packs`, { pack: "ai_500" }, owner);
    expect(buy.json.credited).toBe(500);
    expect((await chat()).status).toBe(200);
    const p = (await t.call("GET", `${B}/billing/plan`, undefined, owner)).json;
    expect(p.usage.find((u: any) => u.meter === "ai")).toMatchObject({ extra: 499 });
    expect(p.packs.map((x: any) => x.key)).toEqual(["texts_500", "texts_2000", "ai_500"]);
    // Next month the plan allowance comes back first; credits stay.
    t.setNow(new Date("2026-12-02T15:00:00Z"));
    owner = await t.signIn("owner@packs.test");
    expect((await chat()).status).toBe(200);
    const after = (await t.call("GET", `${B}/billing/plan`, undefined, owner)).json.usage.find((u: any) => u.meter === "ai");
    expect(after).toMatchObject({ used: 1, extra: 499 });
  });

  it("prices every pack for at least 70% margin after Stripe's fee", () => {
    const unit = { sms: 0.0144, ai: 0.01 };
    for (const p of Object.values(PACKS)) {
      const price = p.price / 100;
      expect(1 - (p.amount * unit[p.meter] + price * 0.029 + 0.3) / price).toBeGreaterThanOrEqual(0.7);
    }
  });
});

describe("bring your own AI", () => {
  it("is on Growth and Pro, checks the key, and then doesn't count toward AI limits", async () => {
    expect((await t.call("PUT", `${B}/ai-provider`, { provider: "openai", apiKey: "sk-good-key-123" }, owner)).json.code).toBe("upgrade_required");
    await t.call("POST", `${B}/billing/subscribe`, { tier: "growth" }, owner);
    const bad = await t.call("PUT", `${B}/ai-provider`, { provider: "openai", apiKey: "sk-bad-key-000" }, owner);
    expect(bad.status).toBe(400);
    expect(bad.json.message).not.toContain("sk-bad-key-000");
    const ok = await t.call("PUT", `${B}/ai-provider`, { provider: "openai", apiKey: "sk-good-key-123" }, owner);
    expect(ok.json.current).toMatchObject({ provider: "openai", model: "gpt-6-luna", last4: "-123", status: "ok" });
    // The key is stored encrypted and never sent back.
    const row = (await t.db.execute(sql`select ai_provider from businesses where id = ${bid}`)).rows[0] as any;
    expect(row.ai_provider.keyEnc).not.toContain("sk-good");
    expect(JSON.stringify((await t.call("GET", B, undefined, owner)).json)).not.toContain("keyEnc");

    await usage("ai", 10_000);
    await t.db.execute(sql`update businesses set credits = '{"sms":0,"ai":0}' where id = ${bid}`);
    ownCalls.length = 0;
    expect((await chat()).status).toBe(200);
    expect(ownCalls).toEqual(["openai:gpt-6-luna"]);
  });

  it("falls back to Furwell's AI and tells the owner when the key breaks", async () => {
    ownKeyWorks = false;
    const r = await chat();
    expect(r.status).toBe(502);
    expect(r.json.code).toBe("byo_ai_error");
    const v = (await t.call("GET", `${B}/ai-provider`, undefined, owner)).json.current;
    expect(v.status).toBe("error");
    await usage("ai", 0);
    platformCalls.length = 0;
    expect((await chat()).status).toBe(200);
    expect(platformCalls.length).toBeGreaterThan(0);
    ownKeyWorks = true;
    expect((await t.call("POST", `${B}/ai-provider/check`, {}, owner)).json.current.status).toBe("ok");
    expect((await t.call("DELETE", `${B}/ai-provider`, undefined, owner)).json.current).toBeNull();
  });

  it("encrypts keys so they round-trip", () => {
    const enc = encryptSecret("sk-secret-value");
    expect(enc).not.toContain("secret");
    expect(decryptSecret(enc)).toBe("sk-secret-value");
  });

  it("translates tool calls to and from OpenAI's format", async () => {
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      const sent = JSON.parse(init.body);
      expect(sent.messages[0]).toEqual({ role: "system", content: "sys" });
      expect(sent.messages.at(-1)).toEqual({ role: "tool", tool_call_id: "call_1", content: "{\"ok\":true}" });
      expect(sent.tools[0].function.name).toBe("find_slots");
      return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "call_2", function: { name: "book", arguments: "{\"day\":\"mon\"}" } }] } }] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = await openAiAi("sk-x", "gpt-6-luna").create({
      system: "sys",
      tools: [{ name: "find_slots", description: "d", input_schema: { type: "object", properties: {} } }],
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: [{ type: "tool_use", id: "call_1", name: "find_slots", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: "{\"ok\":true}" }] },
      ],
    });
    vi.unstubAllGlobals();
    expect(r).toEqual({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "call_2", name: "book", input: { day: "mon" } }] });
  });
});
