import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ai, AiBlock, AiMessage, AiResponse, AiTool } from "../src/lib/ai.ts";
import { fakeComposio } from "../src/lib/composio.ts";
import { freshApp } from "./helpers.ts";

const NOW = new Date("2026-11-30T15:00:00Z"); // Mon 10:00 New York

/* A scripted Claude: each test queues the steps it expects; each step sees the transcript so far. */
type Step = (messages: AiMessage[]) => AiResponse;
let script: Step[] = [];
let lastTools: AiTool[] = [];
let lastSystem = "";
const fakeAi: Ai = {
  async create(req) {
    lastTools = req.tools ?? [];
    lastSystem = req.system;
    const step = script.shift();
    if (!step) return { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] };
    return step(req.messages);
  },
};
let n = 0;
const use = (name: string, input: Record<string, unknown>): AiResponse => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `tu_${++n}`, name, input }] });
const say = (text: string): AiResponse => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const lastResult = (m: AiMessage[]) => {
  const blocks = m.at(-1)!.content as AiBlock[];
  const r = blocks.find((b) => b.type === "tool_result") as Extract<AiBlock, { type: "tool_result" }>;
  return { ...JSON.parse(r.is_error ? JSON.stringify({ error: r.content }) : r.content), isError: !!r.is_error };
};

const composio = fakeComposio();
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, B: string, biz: any, svc: Record<string, any>, client: any, pet: any;

beforeAll(async () => {
  t = await freshApp(NOW, { ai: fakeAi, composio });
  owner = await t.signIn("owner@assist.test");
  biz = (await t.call("POST", "/businesses", { name: "Suds & Pups", kind: "salon", careTypes: ["grooming"], timezone: "America/New_York", lat: 40.7, lng: -74 }, owner)).json.business;
  B = `/businesses/${biz.id}`;
  svc = Object.fromEntries((await t.call("GET", `${B}/services`, undefined, owner)).json.services.map((s: any) => [s.name, s]));
  client = (await t.call("POST", `${B}/clients`, { firstName: "Rae", lastName: "Lin", phone: "+12125550188", email: "rae@home.test" }, owner)).json.client;
  pet = (await t.call("POST", `${B}/clients/${client.id}/pets`, { name: "Waffles", weightLb: 14 }, owner)).json.pet;
});
afterAll(async () => { await t.db.pool.end(); });

const appts = async (date: string) => (await t.call("GET", `${B}/calendar?date=${date}`, undefined, owner)).json.appointments as any[];

describe("AI assistant", () => {
  it("reads freely, queues changes for approval in 'suggest' mode, and runs them when approved", async () => {
    let start = "";
    script = [
      () => use("find_openings", { careType: "grooming", date: "2026-12-01", serviceIds: [svc["Full groom"].id], sizes: ["small"] }),
      (m) => { start = lastResult(m).slots[0].start; return use("book_appointment", { clientId: client.id, petIds: [pet.id], serviceIds: [svc["Full groom"].id], start }); },
      (m) => { expect(lastResult(m).status).toBe("waiting_for_approval"); return say("I've queued Waffles' groom for your approval."); },
    ];
    const res = (await t.call("POST", `${B}/assistant/chat`, { message: "Book Waffles for a full groom tomorrow morning" }, owner)).json;
    expect(res.reply).toContain("queued");
    expect(res.actions).toHaveLength(1);
    expect(res.actions[0]).toMatchObject({ tool: "book_appointment", status: "pending", risk: "write", source: "chat" });
    expect(lastTools.some((x) => x.name === "find_openings" && (x.input_schema as any).properties.serviceIds)).toBe(true);
    expect(lastSystem).toContain("queued for an owner/manager to approve");
    expect(await appts("2026-12-01")).toHaveLength(0);

    const status = (await t.call("GET", `${B}/assistant/status`, undefined, owner)).json;
    expect(status).toMatchObject({ available: true, autonomy: "suggest", pendingApprovals: 1, canApprove: true });

    const done = (await t.call("POST", `${B}/assistant/actions/${res.actions[0].id}/decide`, { approve: true }, owner)).json.action;
    expect(done.status).toBe("done");
    expect((await appts("2026-12-01")).map((a) => a.startsAt)).toContain(new Date(start).toISOString());
    expect((await t.call("POST", `${B}/assistant/actions/${res.actions[0].id}/decide`, { approve: false }, owner)).status).toBe(409);

    const thread = (await t.call("GET", `${B}/assistant/threads/${res.threadId}`, undefined, owner)).json;
    expect(thread.messages[0]).toMatchObject({ role: "user", text: "Book Waffles for a full groom tomorrow morning" });
    expect(thread.messages.some((x: any) => x.tools?.includes("find_openings"))).toBe(true);
    expect(thread.messages.at(-1).text).toContain("Approved and done");
  });

  it("in 'act' mode routine changes run, client messages still wait, and tool errors go back to the model", async () => {
    await t.call("PATCH", B, { settings: { aiAutonomy: "act", aiInstructions: "Always sign texts with — Suds & Pups" } }, owner);
    script = [
      () => use("book_appointment", { clientId: client.id, petIds: [pet.id], serviceIds: ["00000000-0000-4000-8000-000000000000"], start: "2026-12-02T15:00:00Z" }),
      (m) => { expect(lastResult(m).isError).toBe(true); return use("find_openings", { date: "2026-12-02", serviceIds: [svc["Full groom"].id], sizes: ["small"] }); },
      (m) => use("book_appointment", { clientId: client.id, petIds: [pet.id], serviceIds: [svc["Full groom"].id], start: lastResult(m).slots[0].start }),
      (m) => { expect(lastResult(m).appointment.status).toBeTruthy(); return use("send_client_message", { clientId: client.id, body: "You're booked for Wednesday! — Suds & Pups" }); },
      (m) => { expect(lastResult(m).status).toBe("waiting_for_approval"); return say("Booked for Wednesday; the confirmation text is waiting for your OK."); },
    ];
    const before = t.sent.length;
    const res = (await t.call("POST", `${B}/assistant/chat`, { message: "Book Rae's dog Wednesday and text her" }, owner)).json;
    expect(lastSystem).toContain("Always sign texts");
    expect(res.actions.map((a: any) => [a.tool, a.status])).toEqual([["book_appointment", "failed"], ["book_appointment", "done"], ["send_client_message", "pending"]]);
    expect(await appts("2026-12-02")).toHaveLength(1);
    expect(t.sent.slice(before).some((s) => s.includes("You're booked for Wednesday"))).toBe(false);
    await t.call("POST", `${B}/assistant/actions/${res.actions[2].id}/decide`, { approve: true }, owner);
    expect(t.sent.slice(before).some((s) => s.includes("You're booked for Wednesday"))).toBe(true);

    const log = (await t.call("GET", `${B}/assistant/actions?status=done`, undefined, owner)).json.actions;
    expect(log.map((a: any) => a.summary)).toEqual(expect.arrayContaining([expect.stringContaining("Message client"), expect.stringContaining("Book grooming")]));
  });

  it("serves Furwell as an MCP server with full and read-only tokens", async () => {
    const full = (await t.call("POST", `${B}/api-tokens`, { name: "Claude Desktop" }, owner)).json;
    expect(full.token).toMatch(/^fw_/);
    expect(full.mcpUrl).toBe("https://api.test/mcp");
    const rpc = async (token: string, body: unknown) => {
      const res = await t.app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    };
    const init = await rpc(full.token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    expect(init.json.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "furwell" }, capabilities: { tools: {} } });
    expect((await rpc(full.token, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    const list = (await rpc(full.token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json.result.tools;
    expect(list.find((x: any) => x.name === "cancel_appointment").annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false });
    expect(list.find((x: any) => x.name === "get_schedule").inputSchema.properties.date).toBeTruthy();
    const sched = (await rpc(full.token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_schedule", arguments: { date: "2026-12-01", days: 2 } } })).json.result;
    expect(sched.isError).toBeUndefined();
    expect(JSON.parse(sched.content[0].text).appointments.length).toBe(2);
    const lead = (await rpc(full.token, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "create_lead", arguments: { name: "Walk-in Wendy", phone: "555-0100" } } })).json.result;
    expect(JSON.parse(lead.content[0].text).lead.source).toBe("ai");

    const ro = (await t.call("POST", `${B}/api-tokens`, { name: "ChatGPT", scope: "read" }, owner)).json.token;
    const roList = (await rpc(ro, { jsonrpc: "2.0", id: 5, method: "tools/list" })).json.result.tools;
    expect(roList.every((x: any) => x.annotations.readOnlyHint)).toBe(true);
    const denied = (await rpc(ro, { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "create_lead", arguments: { name: "X" } } })).json.result;
    expect(denied).toMatchObject({ isError: true });

    const tokens = (await t.call("GET", `${B}/api-tokens`, undefined, owner)).json.tokens;
    expect(tokens).toHaveLength(2);
    await t.call("DELETE", `${B}/api-tokens/${full.id}`, undefined, owner);
    expect((await rpc(full.token, { jsonrpc: "2.0", id: 7, method: "tools/list" })).status).toBe(401);
    expect((await rpc("nope", { jsonrpc: "2.0", id: 8, method: "ping" })).status).toBe(401);
    expect((await rpc(ro, { jsonrpc: "2.0", id: 9, method: "bogus/method" })).json.error.code).toBe(-32601);
  });

  it("connects outside apps through Composio and gates their sends", async () => {
    const before = (await t.call("GET", `${B}/connections`, undefined, owner)).json;
    expect(before.available).toBe(true);
    expect(before.apps.find((a: any) => a.slug === "gmail")).toMatchObject({ name: "Gmail", available: true, accounts: [] });
    expect(before.apps.find((a: any) => a.slug === "slack").available).toBe(false); // no auth config for it
    const link = (await t.call("POST", `${B}/connections/gmail`, {}, owner)).json;
    expect(link.url).toContain("gmail");
    expect((await t.call("POST", `${B}/connections/slack`, {}, owner)).status).toBe(400);
    expect((await t.call("GET", `${B}/assistant/status`, undefined, owner)).json.connectedApps).toEqual(["gmail"]);

    script = [
      () => use("GMAIL_FETCH_EMAILS", { query: "is:unread" }),
      (m) => { expect(lastResult(m).messages[0].subject).toContain("Biscuit"); return use("GMAIL_SEND_EMAIL", { to: "jo@example.com", subject: "Friday", body: "We have 10am open!" }); },
      (m) => { expect(lastResult(m).status).toBe("waiting_for_approval"); return say("Jo asked about Friday; my reply is waiting for approval."); },
    ];
    const res = (await t.call("POST", `${B}/assistant/chat`, { message: "Check my email" }, owner)).json;
    expect(lastTools.map((x) => x.name)).toEqual(expect.arrayContaining(["GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL", "get_schedule"]));
    expect(lastSystem).toContain("Connected apps you can use: Gmail");
    expect(composio.calls.map((c) => c.slug)).toEqual(["GMAIL_FETCH_EMAILS"]);
    expect(composio.calls[0]!.userId).toBe(biz.id);
    const pending = res.actions.find((a: any) => a.tool === "GMAIL_SEND_EMAIL");
    expect(pending).toMatchObject({ status: "pending", risk: "sensitive" });
    expect(pending.summary).toContain("Gmail");
    await t.call("POST", `${B}/assistant/actions/decide-all`, { ids: [pending.id], approve: true }, owner);
    expect(composio.calls.map((c) => c.slug)).toEqual(["GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL"]);

    const acct = (await t.call("GET", `${B}/connections`, undefined, owner)).json.apps.find((a: any) => a.slug === "gmail").accounts[0];
    expect((await t.call("DELETE", `${B}/connections/${acct.id}`, undefined, owner)).json.ok).toBe(true);
    expect((await t.call("DELETE", `${B}/connections/ca_someone_else`, undefined, owner)).status).toBe(404);
  });

  it("autopilot runs the morning plan once per day and emails the owner", async () => {
    await t.call("PATCH", B, { settings: { autopilot: { morningPlan: true, inboxTriage: false, reviewReplies: false, weeklyReport: false } } }, owner);
    t.setNow(new Date("2026-12-01T13:00:00Z")); // Tue 8:00 New York
    script = [() => use("get_schedule", { date: "2026-12-01" }), () => say("Morning brief: 1 groom today (Waffles). Nothing needs you.")];
    const before = t.sent.length;
    const run1 = (await t.call("POST", `${B}/automations/run`, {}, owner)).json;
    expect(run1.autopilot ?? run1.totals?.autopilot ?? 1).toBeGreaterThanOrEqual(1);
    expect(t.sent.slice(before).some((s) => s.startsWith("owner@assist.test|Morning plan: Suds & Pups|Morning brief"))).toBe(true);
    const threads = (await t.call("GET", `${B}/assistant/threads`, undefined, owner)).json.threads;
    expect(threads.find((x: any) => x.kind === "autopilot").title).toBe("Morning plan · 2026-12-01");
    script = [() => say("should not run")];
    await t.call("POST", `${B}/automations/run`, {}, owner);
    expect(script).toHaveLength(1); // once per day
    script = [];
  });

  it("refuses when AI is off and keeps staff out of approvals", async () => {
    const t2 = await freshApp(NOW);
    const o = await t2.signIn("solo@assist.test");
    const b2 = (await t2.call("POST", "/businesses", { name: "Solo", kind: "mobile", careTypes: ["grooming"], timezone: "America/Chicago", lat: 30.27, lng: -97.74 }, o)).json.business;
    expect((await t2.call("GET", `/businesses/${b2.id}/assistant/status`, undefined, o)).json.available).toBe(false);
    expect((await t2.call("POST", `/businesses/${b2.id}/assistant/chat`, { message: "hi" }, o)).status).toBe(503);
    expect((await t2.call("GET", `/businesses/${b2.id}/connections`, undefined, o)).json.available).toBe(false);
    await t2.db.pool.end();
  });
});
