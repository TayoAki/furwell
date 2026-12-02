import { requireFeature } from "../services/usage.ts";
import { createHmac, timingSafeEqual } from "node:crypto";
import { addDaysIso, zonedParts } from "@furwell/core";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Business, Deps, Env } from "../context.ts";
import { agreements, agreementSignatures, appointments, bookingDrafts, businesses, campaigns, clients, leads, messages, pets, reportCards } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { newToken } from "../lib/crypto.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { runAutomations } from "../services/automations.ts";
import { fill, receiveSms, sendToClient } from "../services/messaging.ts";
import { replyToLead } from "../services/growth-auto.ts";
import { segmentClients, segmentSchema } from "../services/segments.ts";

const uuid = z.string().uuid();
const careType = z.enum(["grooming", "boarding", "daycare", "scoop", "rental", "event"]);

/** Agreements this client still has to sign before booking `care` online. */
export async function missingAgreements(deps: Deps, businessId: string, clientId: string | null, care: string) {
  const req = await deps.db.select().from(agreements).where(and(eq(agreements.businessId, businessId), eq(agreements.active, true), sql`${care} = any(${agreements.requiredFor})`));
  if (!req.length) return [];
  const signed = clientId ? await deps.db.select().from(agreementSignatures).where(and(eq(agreementSignatures.clientId, clientId), inArray(agreementSignatures.agreementId, req.map((a) => a.id)))) : [];
  return req.filter((a) => !signed.some((s) => s.agreementId === a.id && s.version === a.version)).map((a) => ({ id: a.id, title: a.title }));
}

export async function requireAgreements(deps: Deps, businessId: string, clientId: string, care: string) {
  const missing = await missingAgreements(deps, businessId, clientId, care);
  if (missing.length) throw new HttpError(409, `Please sign: ${missing.map((m) => m.title).join(", ")}.`, "agreement_required");
}

export function crmAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  const client = async (bid: string, id: string) => {
    const c = await db.query.clients.findFirst({ where: and(eq(clients.id, id), eq(clients.businessId, bid)) });
    if (!c) throw notFound("Client");
    return c;
  };

  /* --------------------------------- inbox --------------------------------- */
  r.get("/:businessId/inbox", can("clients.view"), async (c) => {
    const bid = c.get("business").id;
    const rows = await db.execute<{ client_id: string; first_name: string; last_name: string; phone: string | null; body: string; direction: string; created_at: string; unread: number }>(sql`
      select distinct on (m.client_id) m.client_id, cl.first_name, cl.last_name, cl.phone, m.body, m.direction, m.created_at,
        (select count(*)::int from messages u where u.client_id = m.client_id and u.direction = 'in' and u.read_at is null) unread
      from messages m join clients cl on cl.id = m.client_id
      where m.business_id = ${bid} and m.client_id is not null
      order by m.client_id, m.created_at desc`);
    const list = rows.rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    return c.json({ conversations: list.map((x) => ({ clientId: x.client_id, name: `${x.first_name} ${x.last_name}`.trim(), phone: x.phone, last: x.body, direction: x.direction, at: x.created_at, unread: x.unread })) });
  });
  r.get("/:businessId/clients/:id/messages", can("clients.view"), async (c) => {
    const cl = await client(c.get("business").id, c.req.param("id"));
    const rows = await db.select().from(messages).where(eq(messages.clientId, cl.id)).orderBy(asc(messages.createdAt)).limit(500);
    await db.update(messages).set({ readAt: new Date() }).where(and(eq(messages.clientId, cl.id), eq(messages.direction, "in"), isNull(messages.readAt)));
    return c.json({ client: { id: cl.id, name: `${cl.firstName} ${cl.lastName}`.trim(), phone: cl.phone, email: cl.email, smsOptOut: cl.smsOptOut }, messages: rows });
  });
  r.post("/:businessId/clients/:id/messages", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ body: z.string().min(1).max(1600), prefer: z.enum(["sms", "email"]).optional() }));
    const b = c.get("business");
    const cl = await client(b.id, c.req.param("id"));
    if (cl.smsOptOut && p.prefer !== "email" && !cl.email) throw new HttpError(409, "This client replied STOP and has no email.", "opted_out");
    const res = await sendToClient(deps, b, cl, p.body, { source: "manual", userId: c.get("user").id, prefer: p.prefer });
    return c.json(res, 201);
  });

  /* ------------------------------- segments & campaigns ------------------------------- */
  r.post("/:businessId/segments/preview", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ segment: segmentSchema }));
    const list = await segmentClients(deps, c.get("business").id, p.segment, deps.now?.());
    return c.json({ count: list.length, sample: list.slice(0, 20).map((x) => ({ id: x.id, name: `${x.firstName} ${x.lastName}`.trim(), phone: x.phone, email: x.email })) });
  });
  r.get("/:businessId/campaigns", can("clients.manage"), async (c) =>
    c.json({ campaigns: await db.select().from(campaigns).where(eq(campaigns.businessId, c.get("business").id)).orderBy(desc(campaigns.createdAt)) }));
  r.post("/:businessId/campaigns", can("business.manage"), async (c) => {
    requireFeature(deps, c.get("business"), "campaigns");
    const p = await body(c, z.object({ name: z.string().min(1).max(80), body: z.string().min(1).max(640), segment: segmentSchema }));
    const b = c.get("business");
    const list = await segmentClients(deps, b.id, { ...p.segment, marketingOnly: true }, deps.now?.());
    const [camp] = await db.insert(campaigns).values({ businessId: b.id, name: p.name, body: p.body, segment: p.segment }).returning();
    let sent = 0, skipped = 0;
    for (const cl of list) {
      if (cl.smsOptOut && !cl.email) { skipped++; continue; }
      const text = `${fill(p.body, cl, b)}${cl.phone && !cl.smsOptOut ? " Reply STOP to opt out." : ""}`;
      const res = await sendToClient(deps, b, cl, text, { source: `campaign:${camp!.id}`, subject: p.name });
      if (res.delivered) sent++; else skipped++;
    }
    const [done] = await db.update(campaigns).set({ sentCount: sent, skippedCount: skipped, sentAt: new Date() }).where(eq(campaigns.id, camp!.id)).returning();
    return c.json({ campaign: done, audience: list.length }, 201);
  });

  /* ------------------------------------ leads ------------------------------------ */
  const leadBody = z.object({ name: z.string().min(1).max(80), email: z.string().email().nullable().optional(), phone: z.string().max(30).nullable().optional(), source: z.enum(["web", "phone", "referral", "ai", "other"]).optional(), status: z.enum(["new", "contacted", "won", "lost"]).optional(), interest: z.string().max(500).optional(), notes: z.string().max(5000).optional() });
  r.get("/:businessId/leads", can("clients.view"), async (c) =>
    c.json({ leads: await db.select().from(leads).where(eq(leads.businessId, c.get("business").id)).orderBy(desc(leads.createdAt)).limit(500) }));
  r.post("/:businessId/leads", can("clients.manage"), async (c) => {
    const p = await body(c, leadBody);
    const [row] = await db.insert(leads).values({ ...p, businessId: c.get("business").id }).returning();
    return c.json({ lead: row }, 201);
  });
  r.patch("/:businessId/leads/:id", can("clients.manage"), async (c) => {
    const p = await body(c, leadBody.partial());
    const [row] = await db.update(leads).set(p).where(and(eq(leads.id, c.req.param("id")), eq(leads.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Lead");
    return c.json({ lead: row });
  });
  r.post("/:businessId/leads/:id/convert", can("clients.manage"), async (c) => {
    const bid = c.get("business").id;
    const lead = await db.query.leads.findFirst({ where: and(eq(leads.id, c.req.param("id")), eq(leads.businessId, bid)) });
    if (!lead) throw notFound("Lead");
    if (lead.clientId) return c.json({ clientId: lead.clientId });
    const [first, ...rest] = lead.name.split(" ");
    const [cl] = await db.insert(clients).values({ businessId: bid, firstName: first ?? lead.name, lastName: rest.join(" "), email: lead.email?.toLowerCase() ?? null, phone: lead.phone, notes: lead.interest, source: "staff" }).returning();
    await db.update(leads).set({ status: "won", clientId: cl!.id }).where(eq(leads.id, lead.id));
    await db.update(messages).set({ clientId: cl!.id }).where(eq(messages.leadId, lead.id));
    return c.json({ clientId: cl!.id }, 201);
  });

  /* ---------------------------------- agreements ---------------------------------- */
  const agreementBody = z.object({ title: z.string().min(1).max(120), body: z.string().min(1).max(20000), requiredFor: z.array(careType).default([]), active: z.boolean().optional() });
  r.get("/:businessId/agreements", can("clients.view"), async (c) => {
    const bid = c.get("business").id;
    const rows = await db.select().from(agreements).where(eq(agreements.businessId, bid)).orderBy(asc(agreements.createdAt));
    const counts = await db.select({ id: agreementSignatures.agreementId, n: sql<number>`count(*)::int` }).from(agreementSignatures).where(inArray(agreementSignatures.agreementId, rows.length ? rows.map((a) => a.id) : ["00000000-0000-0000-0000-000000000000"])).groupBy(agreementSignatures.agreementId);
    return c.json({ agreements: rows.map((a) => ({ ...a, signatures: counts.find((x) => x.id === a.id)?.n ?? 0 })) });
  });
  r.post("/:businessId/agreements", can("business.manage"), async (c) => {
    const p = await body(c, agreementBody);
    const [row] = await db.insert(agreements).values({ ...p, businessId: c.get("business").id }).returning();
    return c.json({ agreement: row }, 201);
  });
  /** Editing the text bumps the version, so everyone signs the new wording. */
  r.patch("/:businessId/agreements/:id", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ title: z.string().min(1).max(120), body: z.string().min(1).max(20000), requiredFor: z.array(careType), active: z.boolean() }).partial());
    const cur = await db.query.agreements.findFirst({ where: and(eq(agreements.id, c.req.param("id")), eq(agreements.businessId, c.get("business").id)) });
    if (!cur) throw notFound("Agreement");
    const [row] = await db.update(agreements).set({ ...p, version: p.body && p.body !== cur.body ? cur.version + 1 : cur.version }).where(eq(agreements.id, cur.id)).returning();
    return c.json({ agreement: row });
  });
  r.get("/:businessId/clients/:id/agreements", can("clients.view"), async (c) => {
    const bid = c.get("business").id;
    const cl = await client(bid, c.req.param("id"));
    const all = await db.select().from(agreements).where(and(eq(agreements.businessId, bid), eq(agreements.active, true)));
    const sigs = await db.select().from(agreementSignatures).where(eq(agreementSignatures.clientId, cl.id));
    return c.json({ agreements: all.map((a) => { const s = sigs.filter((x) => x.agreementId === a.id).sort((x, y) => y.version - x.version)[0]; return { id: a.id, title: a.title, version: a.version, signedVersion: s?.version ?? null, signedAt: s?.signedAt ?? null, signedName: s?.signedName ?? null, current: s?.version === a.version }; }) });
  });

  /* --------------------------------- report cards --------------------------------- */
  r.get("/:businessId/appointments/:id/report-cards", can("calendar.view"), async (c) =>
    c.json({ reportCards: await db.select().from(reportCards).where(and(eq(reportCards.appointmentId, c.req.param("id")), eq(reportCards.businessId, c.get("business").id))) }));
  r.post("/:businessId/appointments/:id/report-card", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({
      petId: uuid.nullable().optional(), mood: z.enum(["great", "good", "nervous", "difficult"]).optional(), notes: z.string().max(3000).default(""),
      photos: z.array(z.string().url().max(500)).max(12).default([]), checklist: z.record(z.string().max(40), z.boolean()).default({}),
      nextVisitWeeks: z.number().int().min(1).max(52).nullable().optional(), send: z.boolean().default(true),
    }));
    const b = c.get("business");
    const m = c.get("membership");
    const a = await db.query.appointments.findFirst({ where: and(eq(appointments.id, c.req.param("id")), eq(appointments.businessId, b.id)) });
    if (!a || (m.role === "staff" && a.staffId !== m.staffId)) throw notFound("Appointment");
    const [card] = await db.insert(reportCards).values({ ...p, businessId: b.id, appointmentId: a.id, token: newToken(), sentAt: p.send ? new Date() : null }).returning();
    let delivered = null;
    if (p.send) {
      const cl = await db.query.clients.findFirst({ where: eq(clients.id, a.clientId) });
      const pet = p.petId ? await db.query.pets.findFirst({ where: eq(pets.id, p.petId) }) : null;
      if (cl) delivered = (await sendToClient(deps, b, cl, `${pet ? `${pet.name}'s` : "Your"} report card from ${b.name} is ready: ${deps.config.webUrl}/r/${card!.token}`, { source: "report_card", subject: "Report card" })).delivered;
    }
    return c.json({ reportCard: card, url: `${deps.config.webUrl}/r/${card!.token}`, delivered }, 201);
  });

  /* ------------------------------ vaccines & automations ------------------------------ */
  r.get("/:businessId/vaccines", can("clients.view"), async (c) => {
    const q = query(c, z.object({ days: z.coerce.number().int().min(0).max(365).default(30) }));
    const b = c.get("business");
    const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
    const until = addDaysIso(today, q.days);
    const rows = await db.execute<{ pet_id: string; pet: string; client_id: string; first_name: string; last_name: string; vaccine: string; expires: string; next_visit: string | null }>(sql`
      select p.id pet_id, p.name pet, c.id client_id, c.first_name, c.last_name, v->>'name' vaccine, v->>'expiresOn' expires,
        (select min(coalesce(a.starts_at::date, a.check_in))::text from appointments a join appointment_items i on i.appointment_id = a.id where i.pet_id = p.id and a.status in ('requested','confirmed') and coalesce(a.starts_at::date, a.check_in) >= ${today}::date) next_visit
      from pets p join clients c on c.id = p.client_id cross join jsonb_array_elements(p.vaccines) v
      where p.business_id = ${b.id} and p.active and (v->>'expiresOn') <= ${until}
      order by v->>'expiresOn'`);
    return c.json({ today, vaccines: rows.rows.map((x) => ({ petId: x.pet_id, pet: x.pet, clientId: x.client_id, client: `${x.first_name} ${x.last_name}`.trim(), vaccine: x.vaccine, expiresOn: x.expires, expired: x.expires < today, nextVisit: x.next_visit })) });
  });
  r.post("/:businessId/automations/run", can("business.manage"), async (c) => c.json({ sent: await runAutomations(deps, c.get("business").id) }));

  return r;
}

/** Customer-facing CRM: lead form, agreements, report cards, booking drafts, and the Twilio inbound webhook. */
export function crmPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  const bySlug = async (slug: string) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, slug) });
    if (!b) throw notFound("Business");
    return b;
  };

  r.post("/public/businesses/:slug/leads", async (c) => {
    const p = await body(c, z.object({ name: z.string().min(1).max(80), email: z.string().email().optional(), phone: z.string().max(30).optional(), interest: z.string().max(1000).optional(), website: z.string().max(0).optional() }));
    if (!p.email && !p.phone) throw new HttpError(400, "Add an email or phone so they can reach you.", "no_contact");
    const b = await bySlug(c.req.param("slug"));
    const [row] = await db.insert(leads).values({ businessId: b.id, name: p.name, email: p.email ?? null, phone: p.phone ?? null, interest: p.interest ?? "", source: "web" }).returning();
    if (b.email) await deps.notify.email(b.email, `New lead: ${p.name}`, `${p.name} (${[p.email, p.phone].filter(Boolean).join(", ")}) asked: ${p.interest ?? "—"}`);
    await replyToLead(deps, b, row!).catch((e) => console.error("[lead reply]", e));
    return c.json({ ok: true, id: row!.id }, 201);
  });

  r.get("/public/businesses/:slug/agreements", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    return c.json({ agreements: await db.select({ id: agreements.id, title: agreements.title, body: agreements.body, requiredFor: agreements.requiredFor, version: agreements.version }).from(agreements).where(and(eq(agreements.businessId, b.id), eq(agreements.active, true))) });
  });
  r.get("/public/me/businesses/:slug/agreements", authed(deps), async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const cl = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.userId, c.get("user").id)) });
    const q = query(c, z.object({ careType: careType.default("grooming") }));
    return c.json({ missing: await missingAgreements(deps, b.id, cl?.id ?? null, q.careType) });
  });
  r.post("/public/me/businesses/:slug/agreements/:id/sign", authed(deps), async (c) => {
    const p = await body(c, z.object({ signedName: z.string().min(2).max(120) }));
    const b = await bySlug(c.req.param("slug"));
    const u = c.get("user");
    const a = await db.query.agreements.findFirst({ where: and(eq(agreements.id, c.req.param("id")), eq(agreements.businessId, b.id), eq(agreements.active, true)) });
    if (!a) throw notFound("Agreement");
    let cl = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.userId, u.id)) });
    if (!cl) {
      const [first, ...rest] = (u.name || p.signedName).split(" ");
      [cl] = await db.insert(clients).values({ businessId: b.id, userId: u.id, email: u.email, phone: u.phone, firstName: first ?? "Client", lastName: rest.join(" "), source: "booking_link" }).returning();
    }
    await db.insert(agreementSignatures).values({ agreementId: a.id, clientId: cl!.id, version: a.version, signedName: p.signedName, ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null }).onConflictDoNothing();
    return c.json({ ok: true }, 201);
  });

  r.get("/public/report-cards/:token", async (c) => {
    const [row] = await db.select({ r: reportCards, b: { name: businesses.name, slug: businesses.slug }, pet: { name: pets.name, photoUrl: pets.photoUrl }, a: { startsAt: appointments.startsAt, checkIn: appointments.checkIn, careType: appointments.careType } })
      .from(reportCards).innerJoin(businesses, eq(businesses.id, reportCards.businessId)).innerJoin(appointments, eq(appointments.id, reportCards.appointmentId)).leftJoin(pets, eq(pets.id, reportCards.petId))
      .where(eq(reportCards.token, c.req.param("token")));
    if (!row) throw notFound("Report card");
    const { token: _t, businessId: _b, ...card } = row.r;
    return c.json({ reportCard: card, business: row.b, pet: row.pet, visit: row.a });
  });

  r.post("/public/me/businesses/:slug/draft", authed(deps), async (c) => {
    const p = await body(c, z.object({ summary: z.string().max(200).default(""), resumePath: z.string().max(200).regex(/^\/(b|s)\/[a-z0-9-]+(\/start)?$/).optional() }));
    const b = await bySlug(c.req.param("slug"));
    await db.insert(bookingDrafts).values({ businessId: b.id, userId: c.get("user").id, summary: p.summary, resumePath: p.resumePath ?? null, updatedAt: deps.now?.() ?? new Date() }).onConflictDoUpdate({ target: [bookingDrafts.businessId, bookingDrafts.userId], set: { summary: p.summary, ...(p.resumePath ? { resumePath: p.resumePath } : {}), nudges: 0, updatedAt: deps.now?.() ?? new Date(), bookedAt: null, nudgedAt: null } });
    return c.json({ ok: true });
  });

  /** Twilio "A message comes in" webhook (application/x-www-form-urlencoded). Signature checked when TWILIO_AUTH_TOKEN is set. */
  r.post("/webhooks/twilio", async (c) => {
    const form = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    const tok = process.env.TWILIO_AUTH_TOKEN;
    if (tok) {
      const url = `${deps.config.apiUrl.replace(/\/$/, "")}/webhooks/twilio`;
      const data = url + Object.keys(form).sort().map((k) => k + form[k]).join("");
      const expected = createHmac("sha1", tok).update(data).digest("base64");
      const got = c.req.header("x-twilio-signature") ?? "";
      if (got.length !== expected.length || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) throw new HttpError(403, "Bad signature.", "bad_signature");
    }
    const res = form.From && form.Body ? await receiveSms(deps, form.From, form.Body) : null;
    if (res && deps.onInboundSms) await deps.onInboundSms(res).catch((e) => console.error("[ai sms]", e));
    return c.body('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', 200, { "Content-Type": "text/xml" });
  });

  return r;
}
