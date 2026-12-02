import { entitled, requireFeature } from "../services/usage.ts";
import { aiFor, PROVIDERS, testProvider, type Provider } from "../services/byo-ai.ts";
import { decryptSecret, encryptSecret, secretsReady } from "../lib/secrets.ts";
import { COMPOSIO_QBO_STATE, viaComposio } from "../services/qbo.ts";
import { and, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Business, Deps, Env } from "../context.ts";
import { agentActions, agentThreads, apiTokens, businesses, memberships, settingsOf, users } from "../db/schema.ts";
import type { AiBlock, AiMessage } from "../lib/ai.ts";
import { authed, can, hasPermission, member } from "../lib/auth.ts";
import { TOOLKITS } from "../lib/composio.ts";
import { newToken, sha256 } from "../lib/crypto.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { AUTOPILOT_JOBS, catalog, chat, decide, forgetConnections, mcpCall, runAutopilot, type Actor, type AutopilotJob } from "../services/agent.ts";
import { jsonSchema } from "../services/tools.ts";

const uuid = z.string().uuid();

/** Turns a stored transcript into what the chat UI shows: user text, assistant text, and the tools it used. */
function display(messages: AiMessage[]) {
  const out: { role: "user" | "assistant"; text: string; tools?: string[] }[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") {
      if (m.role === "user" && m.content.startsWith("[system note]")) continue;
      out.push({ role: m.role, text: m.content });
      continue;
    }
    const blocks = m.content as AiBlock[];
    if (m.role === "user") continue; // tool results
    const text = blocks.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
    const tools = blocks.filter((b) => b.type === "tool_use").map((b) => (b as { name: string }).name);
    const last = out.at(-1);
    if (last?.role === "assistant" && !last.text) { last.text = text; last.tools = [...(last.tools ?? []), ...tools]; }
    else if (last?.role === "assistant" && tools.length && !text) last.tools = [...(last.tools ?? []), ...tools];
    else out.push({ role: "assistant", text, tools });
  }
  return out.filter((m) => m.text || m.tools?.length);
}

/** QuickBooks connected through Composio turns on the daily sales sync; disconnecting it turns it off. Native connections are left alone. */
async function linkQuickBooks(deps: Deps, b: Business, connected: boolean) {
  if (connected && !b.qbo) await deps.db.update(businesses).set({ qbo: { ...COMPOSIO_QBO_STATE } }).where(eq(businesses.id, b.id));
  if (!connected && viaComposio(b)) await deps.db.update(businesses).set({ qbo: null }).where(eq(businesses.id, b.id));
}

export function agentAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  const actor = (c: { get: (k: "business" | "user" | "membership") => any }): Actor => ({ business: c.get("business"), user: c.get("user"), role: c.get("membership").role });

  r.get("/:businessId/assistant/status", can("calendar.view"), async (c) => {
    const a = actor(c);
    const s = settingsOf(a.business);
    const { own, apps } = await catalog(deps, a);
    const pending = hasPermission(a.role, "business.manage") ? (await db.select({ id: agentActions.id }).from(agentActions).where(and(eq(agentActions.businessId, a.business.id), eq(agentActions.status, "pending")))).length : 0;
    return c.json({ available: !!aiFor(deps, c.get("business")).ai, autonomy: s.aiAutonomy, autopilot: s.autopilot, tools: own.length + apps.length, connectedApps: [...new Set(apps.map((t) => t.toolkit))], pendingApprovals: pending, canApprove: hasPermission(a.role, "business.manage") });
  });

  r.post("/:businessId/assistant/chat", can("calendar.view"), async (c) => {
    const p = await body(c, z.object({ message: z.string().min(1).max(4000), threadId: uuid.nullable().optional() }));
    const res = await chat(deps, actor(c), p);
    return c.json(res);
  });

  r.get("/:businessId/assistant/threads", can("calendar.view"), async (c) => {
    const a = actor(c);
    const mgr = hasPermission(a.role, "business.manage");
    const rows = await db.select({ id: agentThreads.id, title: agentThreads.title, kind: agentThreads.kind, updatedAt: agentThreads.updatedAt, userId: agentThreads.userId }).from(agentThreads)
      .where(and(eq(agentThreads.businessId, a.business.id), mgr ? undefined : eq(agentThreads.userId, a.user.id))).orderBy(desc(agentThreads.updatedAt)).limit(100);
    return c.json({ threads: rows });
  });
  r.get("/:businessId/assistant/threads/:id", can("calendar.view"), async (c) => {
    const a = actor(c);
    const t = await db.query.agentThreads.findFirst({ where: and(eq(agentThreads.id, c.req.param("id")), eq(agentThreads.businessId, a.business.id)) });
    if (!t || (t.userId !== a.user.id && !hasPermission(a.role, "business.manage"))) throw notFound("Conversation");
    const actions = await db.select().from(agentActions).where(eq(agentActions.threadId, t.id)).orderBy(agentActions.createdAt);
    return c.json({ thread: { id: t.id, title: t.title, kind: t.kind, updatedAt: t.updatedAt }, messages: display(t.messages as AiMessage[]), actions });
  });
  r.delete("/:businessId/assistant/threads/:id", can("calendar.view"), async (c) => {
    const a = actor(c);
    await db.delete(agentThreads).where(and(eq(agentThreads.id, c.req.param("id")), eq(agentThreads.businessId, a.business.id), hasPermission(a.role, "business.manage") ? undefined : eq(agentThreads.userId, a.user.id)));
    return c.json({ ok: true });
  });

  /** Activity log and approval queue. */
  r.get("/:businessId/assistant/actions", can("business.manage"), async (c) => {
    const q = query(c, z.object({ status: z.enum(["pending", "done", "failed", "rejected", "all"]).default("all"), limit: z.coerce.number().int().min(1).max(200).default(100) }));
    const rows = await db.select({ a: agentActions, by: users.name }).from(agentActions).leftJoin(users, eq(users.id, agentActions.userId))
      .where(and(eq(agentActions.businessId, c.get("business").id), q.status === "all" ? undefined : eq(agentActions.status, q.status))).orderBy(desc(agentActions.createdAt)).limit(q.limit);
    return c.json({ actions: rows.map((x) => ({ ...x.a, requestedBy: x.by })) });
  });
  r.post("/:businessId/assistant/actions/:id/decide", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ approve: z.boolean() }));
    return c.json({ action: await decide(deps, actor(c), c.req.param("id"), p.approve) });
  });
  r.post("/:businessId/assistant/actions/decide-all", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ ids: z.array(uuid).min(1).max(50), approve: z.boolean() }));
    const out = [];
    for (const id of p.ids) { try { out.push(await decide(deps, actor(c), id, p.approve)); } catch { /* already handled */ } }
    return c.json({ actions: out });
  });

  r.post("/:businessId/assistant/autopilot/run", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ job: z.enum(Object.keys(AUTOPILOT_JOBS) as [AutopilotJob, ...AutopilotJob[]]) }));
    if (!deps.ai) throw new HttpError(503, "The assistant isn't switched on yet (ANTHROPIC_API_KEY).", "ai_off");
    return c.json(await runAutopilot(deps, c.get("business"), p.job, actor(c)));
  });

  /* ------------------------------ connected apps (Composio) ------------------------------ */
  r.get("/:businessId/connections", can("business.manage"), async (c) => {
    const b = c.get("business");
    if (!deps.composio) return c.json({ available: false, apps: TOOLKITS.map(({ slug, name, what }) => ({ slug, name, what, available: false, accounts: [] })) });
    const accts = await deps.composio.accounts(b.id).catch(() => []);
    await linkQuickBooks(deps, b, accts.some((x) => x.toolkit === "quickbooks"));
    return c.json({ available: true, apps: TOOLKITS.map(({ slug, name, what }) => ({ slug, name, what, available: deps.composio!.toolkits.includes(slug), accounts: accts.filter((x) => x.toolkit === slug) })) });
  });
  r.post("/:businessId/connections/:toolkit", can("business.manage"), async (c) => {
    if (!deps.composio) throw new HttpError(503, "Connected apps aren't set up on this server (COMPOSIO_API_KEY).", "composio_off");
    const tk = c.req.param("toolkit");
    if (!deps.composio.toolkits.includes(tk)) throw new HttpError(400, "That app isn't available yet.", "unknown_app");
    const b = c.get("business");
    requireFeature(deps, b, tk === "quickbooks" ? "quickbooks" : "connectedApps");
    forgetConnections(b.id);
    return c.json(await deps.composio.link(b.id, tk, `${deps.config.webUrl}/dashboard/${b.id}/settings?connected=${tk}`));
  });
  r.delete("/:businessId/connections/:accountId", can("business.manage"), async (c) => {
    if (!deps.composio) throw new HttpError(503, "Connected apps aren't set up.", "composio_off");
    const b = c.get("business");
    const mine = await deps.composio.accounts(b.id);
    if (!mine.some((x) => x.id === c.req.param("accountId"))) throw notFound("Connection");
    await deps.composio.remove(c.req.param("accountId"));
    forgetConnections(b.id);
    const left = await deps.composio.accounts(b.id).catch(() => mine.filter((x) => x.id !== c.req.param("accountId")));
    await linkQuickBooks(deps, b, left.some((x) => x.toolkit === "quickbooks"));
    return c.json({ ok: true });
  });

  /* ------------------------------ MCP access tokens ------------------------------ */
  r.get("/:businessId/api-tokens", can("business.manage"), async (c) => {
    const rows = await db.select({ id: apiTokens.id, name: apiTokens.name, prefix: apiTokens.prefix, scope: apiTokens.scope, lastUsedAt: apiTokens.lastUsedAt, createdAt: apiTokens.createdAt, owner: users.name })
      .from(apiTokens).innerJoin(users, eq(users.id, apiTokens.userId)).where(and(eq(apiTokens.businessId, c.get("business").id), isNull(apiTokens.revokedAt))).orderBy(desc(apiTokens.createdAt));
    return c.json({ tokens: rows, mcpUrl: `${deps.config.apiUrl}/mcp` });
  });
  /* ---------- Bring your own AI (Growth and Pro) ---------- */
  const providerView = (b: Business) => {
    const p = b.aiProvider;
    return { available: secretsReady(), providers: PROVIDERS, current: p ? { provider: p.provider, model: p.model, last4: p.last4, status: p.status, error: p.error ?? null, checkedAt: p.checkedAt } : null };
  };
  r.get("/:businessId/ai-provider", can("business.manage"), (c) => c.json(providerView(c.get("business"))));
  r.put("/:businessId/ai-provider", can("business.manage"), async (c) => {
    const b = c.get("business");
    requireFeature(deps, b, "byoAi");
    if (!secretsReady()) throw new HttpError(503, "Saving keys needs SECRETS_KEY on the server.", "config");
    const p = await body(c, z.object({ provider: z.enum(Object.keys(PROVIDERS) as [Provider, ...Provider[]]), apiKey: z.string().trim().min(10).max(300), model: z.string().trim().max(120).optional() }));
    const model = p.model || PROVIDERS[p.provider].defaultModel;
    const test = await testProvider(p.provider, p.apiKey, model, deps);
    if (!test.ok) throw new HttpError(400, `That key didn't work with ${model}: ${test.error}`, "byo_ai_invalid");
    const [row] = await db.update(businesses).set({ aiProvider: { provider: p.provider, model, keyEnc: encryptSecret(p.apiKey), last4: p.apiKey.slice(-4), status: "ok", error: null, checkedAt: new Date().toISOString() } }).where(eq(businesses.id, b.id)).returning();
    return c.json(providerView(row!));
  });
  /** Re-test a saved key (after fixing billing at the provider, say) and switch it back on if it works. */
  r.post("/:businessId/ai-provider/check", can("business.manage"), async (c) => {
    const b = c.get("business");
    const p = b.aiProvider;
    if (!p) throw new HttpError(404, "No AI key saved.", "not_found");
    const test = await testProvider(p.provider, decryptSecret(p.keyEnc), p.model, deps);
    const [row] = await db.update(businesses).set({ aiProvider: { ...p, status: test.ok ? "ok" : "error", error: test.ok ? null : test.error, checkedAt: new Date().toISOString() } }).where(eq(businesses.id, b.id)).returning();
    return c.json(providerView(row!));
  });
  r.delete("/:businessId/ai-provider", can("business.manage"), async (c) => {
    const [row] = await db.update(businesses).set({ aiProvider: null }).where(eq(businesses.id, c.get("business").id)).returning();
    return c.json(providerView(row!));
  });

  r.post("/:businessId/api-tokens", can("business.manage"), async (c) => {
    requireFeature(deps, c.get("business"), "apiAccess");
    const p = await body(c, z.object({ name: z.string().min(1).max(60), scope: z.enum(["read", "full"]).default("full") }));
    const token = `fw_${newToken()}`;
    const [row] = await db.insert(apiTokens).values({ businessId: c.get("business").id, userId: c.get("user").id, name: p.name, scope: p.scope, tokenHash: sha256(token), prefix: token.slice(0, 10) }).returning();
    return c.json({ token, id: row!.id, mcpUrl: `${deps.config.apiUrl}/mcp` }, 201);
  });
  r.delete("/:businessId/api-tokens/:id", can("business.manage"), async (c) => {
    const [row] = await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, c.req.param("id")), eq(apiTokens.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Token");
    return c.json({ ok: true });
  });

  return r;
}

/* ====================================== MCP server ====================================== */

const MCP_INSTRUCTIONS = "Furwell runs a pet grooming / boarding / daycare / pooper-scooper business. Use get_business first for context. Dates are YYYY-MM-DD in the business's time zone; money is in cents. Look ids up with list/search tools before acting.";

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: any };

/**
 * Model Context Protocol (Streamable HTTP, JSON responses). Point Claude, ChatGPT, Cursor or any MCP client at
 * `${API_URL}/mcp` with header `Authorization: Bearer fw_…` (create a token in Settings → AI & connected apps).
 */
export function mcpRoutes(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;

  const resolve = async (header: string | undefined) => {
    const token = (header ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token.startsWith("fw_")) return null;
    const row = await db.select({ t: apiTokens, u: users, b: businesses, m: memberships }).from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId)).innerJoin(businesses, eq(businesses.id, apiTokens.businessId))
      .innerJoin(memberships, and(eq(memberships.businessId, apiTokens.businessId), eq(memberships.userId, apiTokens.userId)))
      .where(and(eq(apiTokens.tokenHash, sha256(token)), isNull(apiTokens.revokedAt))).limit(1);
    if (!row[0]) return null;
    // API/MCP access is a Pro feature: tokens stop working if the plan drops below it.
    if (!entitled(deps, row[0].b, "apiAccess")) return null;
    await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row[0].t.id));
    return { actor: { business: row[0].b, user: row[0].u, role: row[0].m.role } as Actor, readOnly: row[0].t.scope === "read" };
  };

  const handle = async (who: NonNullable<Awaited<ReturnType<typeof resolve>>>, m: Rpc) => {
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id ?? null, result });
    const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id ?? null, error: { code, message } });
    switch (m.method) {
      case "initialize":
        return ok({ protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "furwell", title: `Furwell · ${who.actor.business.name}`, version: "1.0.0" }, instructions: MCP_INSTRUCTIONS });
      case "ping":
        return ok({});
      case "tools/list": {
        const { own, apps } = await catalog(deps, who.actor, { readOnly: who.readOnly });
        return ok({ tools: [
          ...own.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: jsonSchema(t), annotations: { title: t.title, readOnlyHint: t.risk === "read", destructiveHint: t.risk === "sensitive", openWorldHint: false } })),
          ...apps.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema, annotations: { readOnlyHint: t.risk === "read", destructiveHint: t.risk === "sensitive", openWorldHint: true } })),
        ] });
      }
      case "tools/call": {
        const name = String(m.params?.name ?? "");
        try {
          const result = await mcpCall(deps, who.actor, who.readOnly, name, (m.params?.arguments ?? {}) as Record<string, unknown>);
          return ok({ content: [{ type: "text", text: JSON.stringify(result, null, 1).slice(0, 60_000) }] });
        } catch (e) {
          return ok({ content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
        }
      }
      case "resources/list": return ok({ resources: [] });
      case "prompts/list": return ok({ prompts: [] });
      default:
        return fail(-32601, `Method not found: ${m.method}`);
    }
  };

  r.post("/", async (c) => {
    const who = await resolve(c.req.header("authorization"));
    if (!who) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing or invalid Furwell token. Create one in Settings → AI & connected apps." } }, 401, { "WWW-Authenticate": 'Bearer realm="furwell"' });
    let payload: Rpc | Rpc[];
    try { payload = await c.req.json(); } catch { return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }
    const list = Array.isArray(payload) ? payload : [payload];
    const replies = [];
    for (const m of list) {
      if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") { replies.push({ jsonrpc: "2.0", id: (m as Rpc)?.id ?? null, error: { code: -32600, message: "Invalid request" } }); continue; }
      if (m.id === undefined) continue; // notifications (e.g. notifications/initialized) get no reply
      replies.push(await handle(who, m));
    }
    if (!replies.length) return c.body(null, 202);
    return c.json(Array.isArray(payload) ? replies : replies[0]);
  });
  r.get("/", (c) => c.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "This server answers POST requests only (no SSE stream)." } }, 405));
  r.delete("/", (c) => c.body(null, 405));
  return r;
}

