import { addDaysIso, isIsoDate, type OfferLine } from "@furwell/core";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Business, Deps, Env } from "../context.ts";
import { businesses, clients, leads, quoteOptions, quotes, services } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_BYTES, newObjectKey } from "../lib/storage.ts";
import { bookEventJob, eventDays, eventMaterials, eventRun, eventSettingsOf, eventStep, notifyNewJob } from "../services/events.ts";
import { replyToLead } from "../services/growth-auto.ts";
import { locate } from "../services/routing.ts";
import { recordPayment, startOnlinePayment } from "../services/booking.ts";
import { acceptQuote, createQuote, declineQuote, draftQuoteWithAi, loadQuote, publicQuote, quoteView, sendQuote, setOptions, updateQuote } from "../services/quotes.ts";
import { requireAgreements } from "./crm.ts";
import { clientForUser } from "./public.ts";

const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const uuid = z.string().uuid();
const minutes = z.number().int().min(0).max(1439);
const line = z.object({ name: z.string().min(1).max(120), quantity: z.number().min(0.01).max(1000), unitPrice: z.number().int().min(0).max(10_000_000), serviceId: uuid.nullable().optional(), photoUrl: z.string().url().max(500).nullable().optional() });
const option = z.object({ name: z.string().min(1).max(80), description: z.string().max(1000).optional(), lines: z.array(line).max(40), photoUrl: z.string().url().max(500).nullable().optional() });
const answers = z.record(z.string(), z.union([z.string().max(1000), z.array(z.string().max(80)).max(20)]));
const quoteFields = z.object({
  title: z.string().max(120),
  eventDate: isoDate.nullable(),
  installFromMin: minutes.nullable(),
  readyByMin: minutes.nullable(),
  takedown: z.boolean(),
  takedownDate: isoDate.nullable(),
  takedownFromMin: minutes.nullable(),
  venue: z.string().max(120),
  venueAddress: z.string().max(200).nullable(),
  message: z.string().max(4000),
  details: answers,
  photos: z.array(z.string().url().max(500)).max(10),
  discount: z.number().int().min(0).max(10_000_000),
  taxPct: z.number().min(0).max(25),
  depositPct: z.number().int().min(0).max(100),
  validUntil: isoDate.nullable(),
}).partial();

/** Catalog items → priced lines (always at the catalog price). */
async function linesFromCatalog(deps: Deps, b: Business, items: { serviceId: string; quantity: number }[], publicOnly: boolean): Promise<OfferLine[]> {
  if (!items.length) throw new HttpError(400, "Choose at least one item.", "no_items");
  const rows = await deps.db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.careType, "event"), eq(services.active, true), inArray(services.id, items.map((i) => i.serviceId))));
  return items.map((i) => {
    const s = rows.find((x) => x.id === i.serviceId);
    if (!s || (publicOnly && !s.bookableOnline)) throw new HttpError(400, "One of those items isn't available to book online.", "bad_item");
    return { serviceId: s.id, name: s.name, unitPrice: s.price.medium, quantity: i.quantity, photoUrl: s.photoUrl };
  });
}

async function withVenue<T extends { venueAddress?: string | null }>(deps: Deps, p: T) {
  if (!p.venueAddress) return p;
  const g = await locate(deps, { address: p.venueAddress });
  return { ...p, lat: g.lat, lng: g.lng };
}

/** Staff: quotes, the day's jobs, materials and event settings, and phone bookings. */
export function eventAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));

  r.get("/:businessId/quotes", can("clients.view"), async (c) => {
    const q = query(c, z.object({ status: z.string().max(20).optional() }));
    const b = c.get("business");
    const rows = await db.select({ q: quotes, c: { firstName: clients.firstName, lastName: clients.lastName } }).from(quotes).innerJoin(clients, eq(clients.id, quotes.clientId))
      .where(and(eq(quotes.businessId, b.id), q.status ? eq(quotes.status, q.status) : undefined)).orderBy(desc(quotes.createdAt)).limit(300);
    const opts = rows.length ? await db.select().from(quoteOptions).where(inArray(quoteOptions.quoteId, rows.map((x) => x.q.id))) : [];
    const { quoteTotals } = await import("@furwell/core");
    return c.json({ quotes: rows.map(({ q: x, c: who }) => {
      const mine = opts.filter((o) => o.quoteId === x.id).map((o) => quoteTotals(o.lines, { discount: x.discount, taxPct: x.taxPct }).total);
      return { id: x.id, number: x.number, status: x.status, title: x.title, eventDate: x.eventDate, client: `${who.firstName} ${who.lastName}`.trim(), options: mine.length, from: mine.length ? Math.min(...mine) : null, createdAt: x.createdAt, sentAt: x.sentAt, viewedAt: x.viewedAt, aiDrafted: x.aiDrafted, photos: x.photos.length };
    }) });
  });

  r.post("/:businessId/quotes", can("clients.manage"), async (c) => {
    const p = await body(c, quoteFields.extend({ clientId: uuid, leadId: uuid.optional(), options: z.array(option).max(3).optional() }));
    const q = await createQuote(deps, c.get("business"), await withVenue(deps, p));
    return c.json({ quote: await quoteView(deps, q) }, 201);
  });
  r.get("/:businessId/quotes/:id", can("clients.view"), async (c) => c.json({ quote: await quoteView(deps, await loadQuote(deps, c.get("business").id, c.req.param("id"))) }));
  r.patch("/:businessId/quotes/:id", can("clients.manage"), async (c) => {
    const p = await body(c, quoteFields);
    const b = c.get("business");
    const q = await updateQuote(deps, b, await loadQuote(deps, b.id, c.req.param("id")), await withVenue(deps, p));
    return c.json({ quote: await quoteView(deps, q) });
  });
  r.put("/:businessId/quotes/:id/options", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ options: z.array(option).max(3) }));
    const b = c.get("business");
    const q = await loadQuote(deps, b.id, c.req.param("id"));
    await setOptions(deps, b, q, p.options);
    return c.json({ quote: await quoteView(deps, q) });
  });
  r.post("/:businessId/quotes/:id/send", can("clients.manage"), async (c) => {
    const b = c.get("business");
    return c.json({ quote: await quoteView(deps, await sendQuote(deps, b, await loadQuote(deps, b.id, c.req.param("id")))) });
  });
  r.post("/:businessId/quotes/:id/ai-draft", can("clients.manage"), async (c) => {
    const b = c.get("business");
    const q = await loadQuote(deps, b.id, c.req.param("id"));
    await draftQuoteWithAi(deps, b, q);
    return c.json({ quote: await quoteView(deps, (await loadQuote(deps, b.id, q.id))) });
  });

  r.get("/:businessId/events/days", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, days: z.coerce.number().int().min(1).max(92).default(31) }));
    return c.json({ days: await eventDays(deps, c.get("business"), q.from, q.days), settings: eventSettingsOf(c.get("business")) });
  });
  r.get("/:businessId/events/run", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ date: isoDate }));
    return c.json({ jobs: await eventRun(deps, c.get("business"), q.date) });
  });
  r.post("/:businessId/events/:appointmentId/step", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ step: z.enum(["on_way", "installed", "taken_down"]), photoUrl: z.string().url().max(500).nullable().optional() }));
    return c.json({ appointment: await eventStep(deps, c.get("business"), c.req.param("appointmentId"), p.step, p.photoUrl) });
  });
  r.get("/:businessId/events/materials", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate.optional() }));
    return c.json(await eventMaterials(deps, c.get("business"), q.from, q.to ?? addDaysIso(q.from, 13)));
  });
  r.put("/:businessId/events/settings", can("business.manage"), async (c) => {
    const p = await body(c, z.object({
      maxJobsPerDay: z.number().int().min(0).max(50), blackoutDates: z.array(isoDate).max(366), leadDays: z.number().int().min(0).max(60),
      nonRefundableDeposit: z.boolean(), balanceDueDays: z.number().int().min(0).max(30), quoteValidDays: z.number().int().min(1).max(90), materialsLeadDays: z.number().int().min(0).max(60),
    }).partial());
    const b = c.get("business");
    const settings = { ...b.settings, events: { ...(b.settings.events ?? {}), ...p } };
    await db.update(businesses).set({ settings }).where(eq(businesses.id, b.id));
    return c.json({ events: eventSettingsOf({ settings }) });
  });

  /** Phone booking: catalog items or custom lines, with the option to book past the daily limit. */
  r.post("/:businessId/events", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({
      clientId: uuid, date: isoDate, items: z.array(z.object({ serviceId: uuid, quantity: z.number().int().min(1).max(500) })).max(40).default([]), lines: z.array(line).max(40).default([]),
      installFromMin: minutes.nullable().optional(), readyByMin: minutes.nullable().optional(), venueAddress: z.string().max(200).nullable().optional(),
      details: answers.optional(), notes: z.string().max(4000).optional(), discount: z.number().int().min(0).optional(), depositPct: z.number().int().min(0).max(100).optional(),
      takedown: z.object({ date: isoDate, fromMin: minutes.nullable().optional() }).nullable().optional(), force: z.boolean().default(false),
    }));
    const b = c.get("business");
    const lines = [...(p.items.length ? await linesFromCatalog(deps, b, p.items, false) : []), ...p.lines];
    const where = p.venueAddress ? await locate(deps, { address: p.venueAddress }) : null;
    const res = await bookEventJob(deps, b, { ...p, lines, address: p.venueAddress ?? null, lat: where?.lat, lng: where?.lng, source: "staff", createdByUserId: c.get("user").id });
    return c.json(res, 201);
  });
  return r;
}

/** Public: open days, the request-a-quote form (with photos), the quote page, and booking set items. */
export function eventPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  const api = deps.config.apiUrl.replace(/\/$/, "");
  const bySlug = async (slug: string) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, slug) });
    if (!b) throw notFound("Business");
    if (!b.careTypes.includes("event")) throw new HttpError(400, `${b.name} doesn't take event jobs.`, "care_type_unavailable");
    return b;
  };

  r.get("/businesses/:slug/event-days", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const q = query(c, z.object({ from: isoDate, days: z.coerce.number().int().min(1).max(92).default(42) }));
    return c.json({ days: (await eventDays(deps, b, q.from, q.days)).map((d) => ({ date: d.date, open: d.open, reason: d.reason })) });
  });

  r.get("/businesses/:slug/event-items", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const rows = await db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.careType, "event"), eq(services.active, true), eq(services.bookableOnline, true))).orderBy(asc(services.sort));
    return c.json({ items: rows.map((s) => ({ id: s.id, name: s.name, description: s.description, category: s.category, price: s.price.medium, photoUrl: s.photoUrl, isAddon: s.isAddon })) });
  });

  /** Inspiration photos for a quote request. No account needed; keys are unguessable and size-limited. */
  r.post("/businesses/:slug/uploads", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object({ contentType: z.enum(Object.keys(ALLOWED_IMAGE_TYPES) as [keyof typeof ALLOWED_IMAGE_TYPES, ...(keyof typeof ALLOWED_IMAGE_TYPES)[]]), size: z.number().int().positive().max(MAX_UPLOAD_BYTES, "Photos can be up to 10 MB.") }));
    const key = newObjectKey(`b/${b.id}/inspo`, p.contentType);
    const signed = await deps.storage.presignUpload(key, p.contentType, p.size);
    return c.json({ uploadUrl: signed.url, headers: signed.headers, key, fileUrl: `${api}/files/${key}`, expiresInSeconds: 600 }, 201);
  });

  /** Request a quote: saves a lead, the customer and a draft quote with their answers and photos, and replies fast. */
  r.post("/businesses/:slug/inquiries", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object({
      name: z.string().min(1).max(80), email: z.string().email().max(120), phone: z.string().max(30).optional(),
      eventType: z.string().max(60).optional(), eventDate: isoDate.optional(), venue: z.string().max(120).optional(), venueAddress: z.string().max(200).optional(),
      colors: z.array(z.string().max(40)).max(10).default([]), size: z.string().max(60).optional(), budget: z.string().max(40).optional(), guests: z.string().max(20).optional(),
      message: z.string().max(4000).default(""),
      photos: z.array(z.string().url().max(500)).max(5).default([]).refine((xs) => xs.every((x) => x.startsWith(`${api}/files/b/${b.id}/inspo/`)), "Upload photos through the form."),
    }));
    const email = p.email.trim().toLowerCase();
    const [first, ...rest] = p.name.trim().split(/\s+/);
    let client = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), sql`lower(${clients.email}) = ${email}`) });
    if (!client) [client] = await db.insert(clients).values({ businessId: b.id, firstName: first ?? "Customer", lastName: rest.join(" "), email, phone: p.phone ?? null, source: "booking_link" }).returning();
    else if (p.phone && !client.phone) [client] = await db.update(clients).set({ phone: p.phone }).where(eq(clients.id, client.id)).returning();
    const what = [p.eventType || "Event", p.size].filter(Boolean).join(" · ");
    const [lead] = await db.insert(leads).values({ businessId: b.id, name: p.name.trim(), email, phone: p.phone ?? null, source: "web", interest: `Quote request: ${what}${p.eventDate ? ` on ${p.eventDate}` : ""}`.slice(0, 200), notes: p.message.slice(0, 2000), clientId: client!.id }).returning();
    const details: Record<string, string | string[]> = Object.fromEntries(Object.entries({ eventType: p.eventType, colors: p.colors.length ? p.colors : undefined, size: p.size, budget: p.budget, guests: p.guests }).filter(([, v]) => v != null && v !== "")) as Record<string, string | string[]>;
    const q = await createQuote(deps, b, await withVenue(deps, { clientId: client!.id, leadId: lead!.id, title: what, eventDate: p.eventDate ?? null, venue: p.venue ?? "", venueAddress: p.venueAddress ?? null, message: p.message, details, photos: p.photos }));
    await replyToLead(deps, b, lead!).catch((e) => console.error("[lead reply]", e));
    return c.json({ ok: true, quoteNumber: q.number }, 201);
  });

  r.get("/quotes/:token", async (c) => c.json(await publicQuote(deps, c.req.param("token"))));
  r.post("/quotes/:token/accept", async (c) => {
    const p = await body(c, z.object({ optionId: uuid, signedName: z.string().max(120).optional(), payOnline: z.boolean().default(true) }));
    return c.json(await acceptQuote(deps, c.req.param("token"), { ...p, ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null }));
  });
  r.post("/quotes/:token/decline", async (c) => {
    const p = await body(c, z.object({ reason: z.string().max(500).optional() }));
    await declineQuote(deps, c.req.param("token"), p.reason);
    return c.json({ ok: true });
  });
  const jobOf = async (token: string) => {
    const q = await db.query.quotes.findFirst({ where: eq(quotes.token, token) });
    if (!q?.appointmentId) throw notFound("Booking");
    const a = await db.query.appointments.findFirst({ where: (t, { eq: e }) => e(t.id, q.appointmentId!) });
    const b = await db.query.businesses.findFirst({ where: eq(businesses.id, q.businessId) });
    if (!a || !b) throw notFound("Booking");
    return { a, b };
  };
  /** Pay the deposit (or, once it's paid, the balance) from the quote link. */
  r.post("/quotes/:token/pay", async (c) => {
    const { a, b } = await jobOf(c.req.param("token"));
    const pay = a.amountPaid >= a.depositDue ? { ...a, depositDue: 0 } : a;
    return c.json({ payment: await startOnlinePayment(deps, b, pay) });
  });
  r.post("/quotes/:token/payment-confirmed", async (c) => {
    const { a } = await jobOf(c.req.param("token"));
    const row = await recordPayment(deps, a.id);
    return c.json({ booking: { paid: row.amountPaid, total: row.subtotal } });
  });

  /** Book set items (bouquets, a standard garland) straight away, no quote. */
  const me = new Hono<Env>();
  me.use("*", authed(deps));
  me.post("/businesses/:slug/events", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object({
      via: z.enum(["marketplace", "booking_link"]).default("booking_link"), date: isoDate,
      items: z.array(z.object({ serviceId: uuid, quantity: z.number().int().min(1).max(100) })).min(1).max(20),
      address: z.string().min(5).max(200), installFromMin: minutes.optional(), details: answers.optional(), notes: z.string().max(2000).optional(),
      phone: z.string().max(30).optional(), payOnline: z.boolean().default(false),
    }));
    let client = await clientForUser(db, b.id, c.get("user"), p.via);
    if (p.phone && p.phone !== client.phone) [client] = await db.update(clients).set({ phone: p.phone }).where(eq(clients.id, client.id)).returning() as [typeof client];
    await requireAgreements(deps, b.id, client.id, "event");
    const lines = await linesFromCatalog(deps, b, p.items, true);
    const where = await locate(deps, { address: p.address });
    const res = await bookEventJob(deps, b, { clientId: client.id, date: p.date, lines, installFromMin: p.installFromMin, address: p.address, lat: where.lat, lng: where.lng, details: p.details, notes: p.notes, source: p.via, createdByUserId: c.get("user").id });
    await notifyNewJob(deps, b, res.appointment, `${client.firstName} ${client.lastName}`.trim());
    const payment = p.payOnline && res.appointment.depositDue > 0 ? await startOnlinePayment(deps, b, res.appointment) : null;
    return c.json({ ...res, payment }, 201);
  });
  r.route("/me", me);
  return r;
}
