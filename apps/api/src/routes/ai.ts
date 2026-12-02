import { entitled } from "../services/usage.ts";
import { aiFor } from "../services/byo-ai.ts";
import { isIsoDate } from "@furwell/core";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { aiConversations, businesses, settingsOf } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { fillGaps, receptionist, suggestTimes } from "../services/ai.ts";

const uuid = z.string().uuid();

export function aiAdmin(deps: Deps) {
  const r = new Hono<Env>();
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  r.get("/:businessId/ai/status", can("calendar.view"), (c) => c.json({ available: !!aiFor(deps, c.get("business")).ai, receptionistOn: settingsOf(c.get("business")).aiReceptionist }));
  r.post("/:businessId/ai/suggest", can("calendar.view"), async (c) => {
    const p = await body(c, z.object({ clientId: uuid, serviceIds: z.array(uuid).min(1), petIds: z.array(uuid).optional(), text: z.string().max(300).optional(), from: z.string().refine(isIsoDate).optional(), days: z.number().int().min(1).max(28).optional(), partOfDay: z.enum(["morning", "afternoon", "evening", "any"]).optional() }));
    return c.json(await suggestTimes(deps, c.get("business"), p));
  });
  r.get("/:businessId/ai/gaps", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ date: z.string().refine(isIsoDate) }));
    return c.json(await fillGaps(deps, c.get("business"), q.date));
  });
  r.get("/:businessId/ai/conversations", can("clients.view"), async (c) => {
    const rows = await deps.db.select().from(aiConversations).where(eq(aiConversations.businessId, c.get("business").id)).orderBy(desc(aiConversations.updatedAt)).limit(100);
    return c.json({ conversations: rows.map((x) => ({ ...x, turns: (x.turns as { role: string; content: unknown }[]).map((t) => ({ role: t.role, text: typeof t.content === "string" ? t.content : (t.content as { type: string; text?: string; name?: string }[]).map((b) => (b.type === "text" ? b.text : b.type === "tool_use" ? `[${b.name}]` : "")).filter(Boolean).join(" ") })).filter((t) => t.text) })) });
  });
  /** Staff can try the receptionist from the dashboard even before switching it on. */
  r.post("/:businessId/ai/test", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ message: z.string().min(1).max(2000), conversationId: uuid.nullable().optional() }));
    return c.json(await receptionist(deps, c.get("business"), { ...p, channel: "web" }));
  });
  return r;
}

export function aiPublic(deps: Deps) {
  const r = new Hono<Env>();
  r.post("/businesses/:slug/assistant", async (c) => {
    const p = await body(c, z.object({ message: z.string().min(1).max(2000), conversationId: uuid.nullable().optional() }));
    const b = await deps.db.query.businesses.findFirst({ where: eq(businesses.slug, c.req.param("slug")) });
    if (!b) throw notFound("Business");
    if (!settingsOf(b).aiReceptionist || !aiFor(deps, b).ai || !entitled(deps, b, "aiReceptionist")) throw new HttpError(404, "Chat isn't available for this business.", "ai_off");
    return c.json(await receptionist(deps, b, { ...p, channel: "web" }));
  });
  return r;
}
