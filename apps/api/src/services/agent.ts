/**
 * The Furwell AI assistant ("operator"): Claude with Furwell's own tools plus the business's connected apps (Composio).
 * Every change it makes or proposes is logged in agent_actions; changes the autonomy setting doesn't allow
 * wait there for an owner/manager to approve.
 */
import { industryOf } from "@furwell/core";
import { entitled } from "./usage.ts";
import { aiFor, useAi } from "./byo-ai.ts";
import { addDaysIso, weekdayOf, zonedParts } from "@furwell/core";
import { and, desc, eq } from "drizzle-orm";
import type { Business, Deps, Role, User } from "../context.ts";
import { agentActions, agentThreads, memberships, sessions, settingsOf, users } from "../db/schema.ts";
import { runTools, type AiBlock, type AiMessage, type AiTool } from "../lib/ai.ts";
import { hasPermission } from "../lib/auth.ts";
import { TOOLKITS, type ComposioTool, type Risk } from "../lib/composio.ts";
import { newToken, sha256 } from "../lib/crypto.ts";
import { HttpError } from "../lib/http.ts";
import { once } from "./messaging.ts";
import { pushToUsers } from "./push.ts";
import { FURWELL_TOOLS, furwellTool, jsonSchema } from "./tools.ts";

export type Source = "chat" | "autopilot" | "mcp";
export interface Actor { business: Business; user: User; role: Role }
interface RunCtx extends Actor { token: string; source: Source; threadId: string | null; autonomy: "suggest" | "act" | "auto"; created: string[] }

const MAX_RESULT = 8000;
/** Small results are kept in the log; big ones are dropped (the transcript has them). */
const storeable = (v: unknown) => { const s = JSON.stringify(v ?? null); return s.length <= MAX_RESULT ? (JSON.parse(s) as unknown) : { truncated: true }; };
const clip = (v: unknown) => {
  const s = JSON.stringify(v ?? null);
  return s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}… [truncated: ask for a narrower range or a specific id]` : s;
};

/** A short-lived session so tool calls go through the normal API as this person (same permissions as the dashboard). */
export async function withSession<T>(deps: Deps, userId: string, fn: (token: string) => Promise<T>): Promise<T> {
  const token = newToken();
  const now = deps.now?.() ?? new Date();
  await deps.db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt: new Date(now.getTime() + 15 * 60_000) });
  try { return await fn(token); } finally { await deps.db.delete(sessions).where(eq(sessions.tokenHash, sha256(token))); }
}

/* ----------------------------------- connected apps ----------------------------------- */

const acctCache = new Map<string, { at: number; toolkits: string[] }>();
export async function connectedToolkits(deps: Deps, businessId: string, fresh = false) {
  if (!deps.composio) return [];
  const hit = acctCache.get(businessId);
  if (!fresh && hit && Date.now() - hit.at < 60_000) return hit.toolkits;
  try {
    const toolkits = [...new Set((await deps.composio.accounts(businessId)).map((a) => a.toolkit))].filter((t) => deps.composio!.toolkits.includes(t));
    acctCache.set(businessId, { at: Date.now(), toolkits });
    return toolkits;
  } catch (e) {
    console.error("[composio accounts]", e instanceof Error ? e.message : e);
    return hit?.toolkits ?? [];
  }
}
export const forgetConnections = (businessId: string) => acctCache.delete(businessId);

/** Furwell tools this role may use (filtering by the route's permission is done by the API; here we hide manager-only tools from staff) plus connected app tools. */
export async function catalog(deps: Deps, a: Actor, opts: { readOnly?: boolean } = {}) {
  const manager = hasPermission(a.role, "business.manage");
  const own = FURWELL_TOOLS.filter((t) => (opts.readOnly ? t.risk === "read" : true) && (manager || !["send_campaign", "create_promo_code", "decide_time_off", "reply_to_review", "publish_shifts", "create_shift", "sales_report", "kpis"].includes(t.name)));
  let apps: ComposioTool[] = [];
  if (deps.composio && manager) {
    const tks = await connectedToolkits(deps, a.business.id);
    if (tks.length) apps = (await deps.composio.tools(tks).catch(() => [])).filter((t) => (opts.readOnly ? t.risk === "read" : true));
  }
  return { own, apps };
}

export function riskOfTool(name: string, apps: ComposioTool[]): Risk {
  return furwellTool(name)?.risk ?? apps.find((t) => t.name === name)?.risk ?? "sensitive";
}

/** Runs one tool for real (no approval check). Throws with a readable message on failure. */
export async function execute(deps: Deps, a: Actor, token: string, name: string, input: Record<string, unknown>, apps: ComposioTool[] = []) {
  const ft = furwellTool(name);
  if (ft) {
    const parsed = ft.input.safeParse(input);
    if (!parsed.success) throw new HttpError(400, `Bad input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"} ${i.message}`).join("; ")}`, "validation");
    const r = ft.req(parsed.data);
    if (!deps.internal) throw new Error("internal API not wired");
    const res = await deps.internal(r.method, `/businesses/${a.business.id}${r.path}`, token, r.body);
    if (res.status >= 400) throw new HttpError(res.status, (res.json as { message?: string } | null)?.message ?? `Failed (${res.status})`, "tool_failed");
    return res.json;
  }
  if (deps.composio && (apps.some((t) => t.name === name) || TOOLKITS.some((t) => name.startsWith(`${t.slug.toUpperCase()}_`)))) {
    if (!hasPermission(a.role, "business.manage")) throw new HttpError(403, "Only owners and managers can use connected apps.", "forbidden");
    return deps.composio.execute(name, a.business.id, input);
  }
  throw new HttpError(404, `No tool named ${name}.`, "unknown_tool");
}

export function needsApproval(autonomy: RunCtx["autonomy"], risk: Risk) {
  if (risk === "read") return false;
  if (autonomy === "auto") return false;
  if (autonomy === "act") return risk === "sensitive";
  return true;
}

function summarize(name: string, input: Record<string, unknown>, apps: ComposioTool[]) {
  const ft = furwellTool(name);
  if (ft?.summary) { try { return ft.summary(ft.input.parse(input)); } catch { /* fall through */ } }
  if (ft) return ft.title;
  const app = apps.find((t) => t.name === name);
  const tk = TOOLKITS.find((t) => t.slug === app?.toolkit)?.name ?? "App";
  const detail = ["subject", "to", "recipient_email", "summary", "caption", "text", "message", "comment"].map((k) => input[k]).find((v) => typeof v === "string") as string | undefined;
  return `${tk}: ${name.replace(/^[A-Z]+_/, "").replace(/_/g, " ").toLowerCase()}${detail ? ` — ${detail.slice(0, 80)}` : ""}`;
}

/** The approval gate + activity log around execute(). Used by chat, autopilot and MCP. */
async function gated(deps: Deps, ctx: RunCtx, name: string, input: Record<string, unknown>, apps: ComposioTool[]) {
  const risk = riskOfTool(name, apps);
  if (risk === "read") return execute(deps, ctx, ctx.token, name, input, apps);
  const base = { businessId: ctx.business.id, threadId: ctx.threadId, source: ctx.source, tool: name, input, risk, summary: summarize(name, input, apps), userId: ctx.user.id };
  if (needsApproval(ctx.autonomy, risk)) {
    const [row] = await deps.db.insert(agentActions).values({ ...base, status: "pending" }).returning();
    ctx.created.push(row!.id);
    if (ctx.source === "autopilot") await notifyApprovers(deps, ctx.business, `Approval needed: ${base.summary}`);
    return { status: "waiting_for_approval", actionId: row!.id, note: "Not done yet. An owner or manager has to approve this in Assistant → Approvals. Tell the user it's queued; don't retry." };
  }
  try {
    const result = await execute(deps, ctx, ctx.token, name, input, apps);
    const [row] = await deps.db.insert(agentActions).values({ ...base, status: "done", result: storeable(result) }).returning();
    ctx.created.push(row!.id);
    return result;
  } catch (e) {
    const [row] = await deps.db.insert(agentActions).values({ ...base, status: "failed", error: e instanceof Error ? e.message : String(e) }).returning();
    ctx.created.push(row!.id);
    throw e;
  }
}

async function notifyApprovers(deps: Deps, b: Business, text: string) {
  const ids = (await deps.db.select().from(memberships).where(eq(memberships.businessId, b.id))).filter((m) => hasPermission(m.role, "business.manage")).map((m) => m.userId);
  await pushToUsers(deps, ids, "staff", "Furwell Assistant", text, { businessId: b.id, screen: "assistant" }).catch(() => 0);
}

/* ----------------------------------- conversation ----------------------------------- */

const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function systemPrompt(deps: Deps, a: Actor, autonomy: RunCtx["autonomy"], apps: string[], extra = "") {
  const b = a.business;
  const s = settingsOf(b);
  const now = deps.now?.() ?? new Date();
  const p = zonedParts(now, b.timezone);
  const rules = {
    suggest: "Every change you make is queued for an owner/manager to approve; reading is free. Propose concrete changes rather than asking permission in chat.",
    act: "Routine changes (booking, rescheduling, statuses, routes, shifts) happen immediately. Messages to clients, cancellations, money (promos, gift cards), public posts and staff time-off decisions are queued for approval.",
    auto: "You may make any change directly. Still be careful: double-check ids, times and amounts before acting.",
  }[autonomy];
  return [
    industryOf(b.industry).key === "pets"
      ? `You are Furwell Assistant, the AI operations manager for ${b.name}, a ${b.kind} pet care business (${b.careTypes.join(", ")}) in ${b.city ?? "their city"}.`
      : `You are Furwell Assistant, the AI operations manager for ${b.name}, ${industryOf(b.industry).aiBusiness} in ${b.city ?? "their city"}. In the tools, "${b.careTypes.map((c) => `${c}" means ${industryOf(b.industry).careTypes[c] ?? c}`).join(", \"")}, "pets" are ${industryOf(b.industry).terms.subjects ?? "not used (the customer's property is the job)"}, and the four size tiers are ${(["small", "medium", "large", "giant"] as const).map((k) => industryOf(b.industry).sizes[k]).join(" / ")}.`,
    `Now: ${DAY[weekdayOf(p.date)]} ${p.date}, ${String(Math.floor(p.minutes / 60)).padStart(2, "0")}:${String(p.minutes % 60).padStart(2, "0")} (${b.timezone}). Use this time zone for every date you pass to tools.`,
    `You're helping ${a.user.name} (role: ${a.role}).`,
    `Autonomy: ${rules}`,
    apps.length ? `Connected apps you can use: ${apps.map((t) => TOOLKITS.find((x) => x.slug === t)?.name ?? t).join(", ")}.` : "No outside apps are connected (Gmail, Calendar, Instagram…). If the user asks for one, tell them to connect it in Settings → Connected apps.",
    "How to work: look things up with tools instead of guessing; never invent ids (get them from list/search tools); prices are in cents; a tool error message tells you what to fix. Make several tool calls in a row when needed. When something is queued for approval, say so plainly.",
    "Write replies for a busy owner: short, plain, lead with the answer or what you did; use a short list only for several items. Never claim you did something a tool didn't confirm.",
    s.aiInstructions ? `Owner's instructions (follow these): ${s.aiInstructions}` : "",
    extra,
  ].filter(Boolean).join("\n");
}

/** Last ~40 messages, never starting on an orphaned tool_result. */
function window(messages: AiMessage[], max = 40) {
  let start = Math.max(0, messages.length - max);
  while (start < messages.length) {
    const m = messages[start]!;
    if (m.role === "user" && (typeof m.content === "string" || !(m.content as AiBlock[]).some((x) => x.type === "tool_result"))) break;
    start++;
  }
  return messages.slice(start);
}

export async function chat(deps: Deps, a: Actor, p: { threadId?: string | null; message: string; source?: Source; kind?: "chat" | "autopilot"; title?: string; extraSystem?: string }) {
  const b = a.business;
  const { ai } = await useAi(deps, b);
  let thread = p.threadId ? await deps.db.query.agentThreads.findFirst({ where: and(eq(agentThreads.id, p.threadId), eq(agentThreads.businessId, b.id)) }) : undefined;
  if (p.threadId && (!thread || (thread.userId && thread.userId !== a.user.id && !hasPermission(a.role, "business.manage")))) throw new HttpError(404, "Conversation not found.", "not_found");
  if (!thread) [thread] = await deps.db.insert(agentThreads).values({ businessId: b.id, userId: a.user.id, kind: p.kind ?? "chat", title: (p.title ?? p.message).slice(0, 80) }).returning();
  const s = settingsOf(b);
  // Acting without approval is a Pro feature; on other plans every change waits for approval.
  const autonomy = entitled(deps, b, "aiActs") ? s.aiAutonomy : "suggest";
  const { own, apps } = await catalog(deps, a);
  const tools: AiTool[] = [...own.map((t) => ({ name: t.name, description: t.description, input_schema: jsonSchema(t) })), ...apps.map(({ name, description, input_schema }) => ({ name, description, input_schema }))];
  const connected = [...new Set(apps.map((t) => t.toolkit))];
  const history = [...(thread!.messages as AiMessage[]), { role: "user" as const, content: p.message }];
  const sent = window(history);
  const created: string[] = [];
  const { reply, messages } = await withSession(deps, a.user.id, (token) => {
    const ctx: RunCtx = { ...a, token, source: p.source ?? "chat", threadId: thread!.id, autonomy, created };
    return runTools(ai, systemPrompt(deps, a, autonomy, connected, p.extraSystem), sent, tools, async (name, input) => JSON.parse(clip(await gated(deps, ctx, name, input, apps))), 12, p.kind !== "autopilot" && process.env.AI_OWNER_CHAT === "smart" ? "smart" : "fast");
  });
  // Keep the whole transcript (window() trims what we send next time).
  const kept = [...history, ...messages.slice(sent.length)];
  await deps.db.update(agentThreads).set({ messages: kept.slice(-200), updatedAt: new Date() }).where(eq(agentThreads.id, thread!.id));
  const actions = created.length ? await deps.db.select().from(agentActions).where(and(eq(agentActions.businessId, b.id), eq(agentActions.threadId, thread!.id))).orderBy(desc(agentActions.createdAt)).limit(created.length) : [];
  return { threadId: thread!.id, reply, actions: actions.reverse() };
}

/** Approve (run as the approver) or reject a queued action. */
export async function decide(deps: Deps, a: Actor, actionId: string, approve: boolean) {
  if (!hasPermission(a.role, "business.manage")) throw new HttpError(403, "Only owners and managers can approve the assistant's actions.", "forbidden");
  const [claimed] = await deps.db.update(agentActions).set({ status: approve ? "running" : "rejected", decidedByUserId: a.user.id, decidedAt: deps.now?.() ?? new Date() })
    .where(and(eq(agentActions.id, actionId), eq(agentActions.businessId, a.business.id), eq(agentActions.status, "pending"))).returning();
  if (!claimed) throw new HttpError(409, "That action was already handled.", "already_decided");
  let final: typeof claimed | undefined = claimed;
  if (approve) {
    const apps = deps.composio ? await deps.composio.tools(await connectedToolkits(deps, a.business.id)).catch(() => []) : [];
    try {
      const result = await withSession(deps, a.user.id, (token) => execute(deps, a, token, claimed.tool, claimed.input, apps));
      [final] = await deps.db.update(agentActions).set({ status: "done", result: storeable(result) }).where(eq(agentActions.id, actionId)).returning();
    } catch (e) {
      [final] = await deps.db.update(agentActions).set({ status: "failed", error: e instanceof Error ? e.message : String(e) }).where(eq(agentActions.id, actionId)).returning();
    }
  }
  if (claimed.threadId) {
    const t = await deps.db.query.agentThreads.findFirst({ where: eq(agentThreads.id, claimed.threadId) });
    if (t) {
      const note = `${final!.status === "done" ? "✅ Approved and done" : final!.status === "failed" ? `⚠️ Approved but failed: ${final!.error}` : "❌ Rejected"}: ${claimed.summary} (by ${a.user.name}).`;
      await deps.db.update(agentThreads).set({ messages: [...(t.messages as AiMessage[]), { role: "user", content: `[system note] ${note}` }, { role: "assistant", content: [{ type: "text", text: note }] }], updatedAt: new Date() }).where(eq(agentThreads.id, t.id));
    }
  }
  return final!;
}

/** Runs one tool for an MCP client (the person in Claude/ChatGPT is driving, so no approval queue; everything is logged). */
export async function mcpCall(deps: Deps, a: Actor, readOnly: boolean, name: string, input: Record<string, unknown>) {
  const { own, apps } = await catalog(deps, a, { readOnly });
  if (!own.some((t) => t.name === name) && !apps.some((t) => t.name === name)) throw new HttpError(403, readOnly ? `${name} isn't available with a read-only token.` : `No tool named ${name}.`, "forbidden");
  return withSession(deps, a.user.id, (token) => gated(deps, { ...a, token, source: "mcp", threadId: null, autonomy: "auto", created: [] }, name, input, apps));
}

/* ----------------------------------- autopilot ----------------------------------- */

export const AUTOPILOT_JOBS = {
  morningPlan: {
    title: "Morning plan",
    prompt: (d: string) => `Run the morning plan for ${d}. 1) Read today's schedule and, for mobile/yard work, the routes; optimize any van route that isn't optimized and auto-assign unassigned yard visits. 2) Find gaps today and tomorrow and fill them: offer them to waitlisted clients or clients due for a visit (message them with a specific time). 3) Check the care board and vaccines expiring this week and flag problems. Then write the owner a morning brief: today's numbers, what you changed, what's waiting for approval, and anything they need to handle.`,
  },
  inboxTriage: {
    title: "Inbox",
    prompt: () => "Triage messages. Read unread client texts in the inbox (and recent unread booking emails if Gmail is connected). Answer clear questions and book clear requests using real openings; leave anything sensitive (complaints, medical, refunds) for the team. Then list what you handled and what needs a human.",
  },
  reviewReplies: {
    title: "Review replies",
    prompt: () => "Reply to every unanswered client review (and Google reviews if Google Business Profile is connected). Thank them by pet name when you can, keep it warm and short; for unhappy reviews apologize, don't argue, and invite them to call. Then summarize.",
  },
  weeklyReport: {
    title: "Weekly report",
    prompt: (d: string) => `Write the weekly report for the week ending ${d}. Use sales_report and kpis for the last 7 days and the 7 before for comparison, plus next week's schedule. Give: revenue and change, visits, rebooking rate, no-shows, busiest/emptiest days next week, and 3 specific actions to grow next week. Don't change anything.`,
  },
} as const;
export type AutopilotJob = keyof typeof AUTOPILOT_JOBS;

export async function ownerActor(deps: Deps, b: Business): Promise<Actor | null> {
  const row = await deps.db.select({ m: memberships, u: users }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.businessId, b.id), eq(memberships.role, "owner"))).limit(1);
  return row[0] ? { business: b, user: row[0].u, role: "owner" } : null;
}

export async function runAutopilot(deps: Deps, b: Business, job: AutopilotJob, actor?: Actor) {
  const a = actor ?? (await ownerActor(deps, b));
  if (!a || !aiFor(deps, a.business).ai) return null;
  const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
  const j = AUTOPILOT_JOBS[job];
  const r = await chat(deps, a, { message: j.prompt(today), source: "autopilot", kind: "autopilot", title: `${j.title} · ${today}`, extraSystem: "This is an unattended autopilot run: nobody will answer questions. Do the work, then finish with the summary." });
  const owners = (await deps.db.select().from(memberships).where(eq(memberships.businessId, b.id))).filter((m) => hasPermission(m.role, "business.manage")).map((m) => m.userId);
  await pushToUsers(deps, owners, "staff", `${j.title} ready`, r.reply.slice(0, 180), { businessId: b.id, screen: "assistant", threadId: r.threadId }).catch(() => 0);
  if (job === "morningPlan" || job === "weeklyReport") {
    const emails = await deps.db.select({ email: users.email }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).where(and(eq(memberships.businessId, b.id), eq(memberships.role, "owner")));
    for (const e of emails) await deps.notify.email(e.email, `${j.title}: ${b.name}`, `${r.reply}\n\nOpen the assistant: ${deps.config.webUrl}/dashboard/${b.id}/assistant`).catch(() => {});
  }
  return r;
}

/** Called from the automations timer. Each job runs at most once per window (keyed in sent_notifications). */
export async function autopilotTick(deps: Deps, b: Business, now: Date) {
  const s = settingsOf(b);
  if (!aiFor(deps, b).ai || !s.autopilot || !entitled(deps, b, "autopilot")) return 0;
  const p = zonedParts(now, b.timezone);
  const hour = Math.floor(p.minutes / 60);
  let ran = 0;
  const go = async (job: AutopilotJob, key: string) => {
    try { if (await once(deps, b.id, `autopilot:${job}:${key}`, () => runAutopilot(deps, b, job))) ran++; }
    catch (e) { console.error(`[autopilot ${job}]`, b.id, e instanceof Error ? e.message : e); }
  };
  if (s.autopilot.morningPlan && hour >= 7 && hour < 11) await go("morningPlan", p.date);
  if (s.autopilot.inboxTriage && hour >= 8 && hour < 20) await go("inboxTriage", `${p.date}:${hour}`);
  if (s.autopilot.reviewReplies && hour >= 10 && hour < 18) await go("reviewReplies", p.date);
  if (s.autopilot.weeklyReport && weekdayOf(p.date) === 1 && hour >= 8 && hour < 12) await go("weeklyReport", addDaysIso(p.date, 0));
  return ran;
}
