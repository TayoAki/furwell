import { zonedParts } from "@furwell/core";
import { and, asc, desc, eq, gte, inArray, lt, ne, notInArray, or, sql } from "drizzle-orm";

const OPEN = ["requested", "confirmed", "checked_in", "in_progress", "ready"] as const;
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { appointmentItems, appointments, businesses, clients, invoices, pets, recurringPlans, sentNotifications, services, settingsOf } from "../db/schema.ts";
import { notifyStaff } from "../services/push.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound } from "../lib/http.ts";
import { crossSellReport, crossSellRules } from "../services/growth-auto.ts";
import { retryClientAutopay } from "../services/yard-billing.ts";
import { handleVoice, handleVoiceDone, twilioSignatureOk } from "../services/calls.ts";

/**
 * The customer's own account page for one business (/account/<slug> on the web): visits, yard plan, card on file,
 * invoices and contact details. Everything is scoped to the signed-in user's client record at that business.
 */
export function portalPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("/me/account", authed(deps));
  r.use("/me/account/*", authed(deps));

  const mine = async (userId: string, slug: string) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, slug) });
    if (!b) throw notFound("Business");
    const cl = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.userId, userId)) });
    return { b, cl: cl ?? null };
  };

  /** Every business this person is a customer of (for the account picker). */
  r.get("/me/account", async (c) => {
    const rows = await db.select({ name: businesses.name, slug: businesses.slug, logoUrl: sql<string | null>`${businesses.site}->>'logoUrl'` }).from(clients)
      .innerJoin(businesses, eq(businesses.id, clients.businessId)).where(eq(clients.userId, c.get("user").id)).orderBy(asc(businesses.name));
    return c.json({ businesses: rows });
  });

  r.get("/me/account/:slug", async (c) => {
    const { b, cl } = await mine(c.get("user").id, c.req.param("slug"));
    const site = (b.site ?? {}) as { logoUrl?: string | null; brandColor?: string };
    const business = { name: b.name, slug: b.slug, phone: b.phone, email: b.email, logoUrl: site.logoUrl ?? null, brandColor: site.brandColor ?? null, industry: b.industry, careTypes: b.careTypes, acceptsCards: b.chargesEnabled };
    if (!cl) return c.json({ business, client: null, plans: [], upcoming: [], past: [], invoices: [], cards: [], pets: [], addons: [] });
    const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
    const day = sql`coalesce((${appointments.startsAt} at time zone ${b.timezone})::date, ${appointments.checkIn})`;
    const visitCols = { id: appointments.id, ref: appointments.ref, careType: appointments.careType, status: appointments.status, startsAt: appointments.startsAt, checkIn: appointments.checkIn, checkOut: appointments.checkOut, subtotal: appointments.subtotal, paymentStatus: appointments.paymentStatus, proofPhotoUrl: appointments.proofPhotoUrl, completedAt: appointments.completedAt, planId: appointments.planId };
    const [plans, upcoming, past, invs, petRows] = await Promise.all([
      db.select({ p: recurringPlans, s: { name: services.name } }).from(recurringPlans).innerJoin(services, eq(services.id, recurringPlans.serviceId)).where(eq(recurringPlans.clientId, cl.id)).orderBy(desc(recurringPlans.createdAt)),
      db.select(visitCols).from(appointments).where(and(eq(appointments.clientId, cl.id), inArray(appointments.status, [...OPEN]), gte(day, sql`${today}::date`))).orderBy(asc(day)).limit(12),
      db.select(visitCols).from(appointments).where(and(eq(appointments.clientId, cl.id), ne(appointments.status, "requested"), or(lt(day, sql`${today}::date`), notInArray(appointments.status, [...OPEN])))).orderBy(desc(day), desc(appointments.completedAt)).limit(20),
      db.select().from(invoices).where(and(eq(invoices.clientId, cl.id), ne(invoices.status, "void"), ne(invoices.status, "draft"))).orderBy(desc(invoices.createdAt)).limit(50),
      db.select({ id: pets.id, name: pets.name }).from(pets).where(and(eq(pets.clientId, cl.id), eq(pets.active, true))),
    ]);
    const ids = [...upcoming, ...past].map((v) => v.id);
    const items = ids.length ? await db.select({ appointmentId: appointmentItems.appointmentId, name: appointmentItems.name }).from(appointmentItems).where(inArray(appointmentItems.appointmentId, ids)) : [];
    const what = (id: string) => items.filter((i) => i.appointmentId === id).map((i) => i.name);
    const cards = cl.stripeCustomerId && b.stripeAccountId ? await deps.payments.listCards(cl.stripeCustomerId).catch(() => []) : [];
    return c.json({
      business,
      client: { firstName: cl.firstName, lastName: cl.lastName, email: cl.email, phone: cl.phone, address: cl.address, gateCode: cl.gateCode, accessNotes: cl.accessNotes, marketingOptIn: cl.marketingOptIn, paymentFailed: cl.tags.includes("payment_failed") },
      plans: plans.map(({ p, s }) => ({ id: p.id, service: s.name, frequency: p.frequency, weekdays: p.weekdays, dogCount: p.dogCount, pricePerVisit: p.pricePerVisit, status: p.status, billing: p.billing, startDate: p.startDate })),
      upcoming: upcoming.map((v) => ({ ...v, services: what(v.id) })),
      past: past.map((v) => ({ ...v, services: what(v.id) })),
      invoices: invs.map((i) => ({ id: i.id, number: i.number, total: i.total, paid: i.paid, status: i.status, createdAt: i.createdAt, dueDate: i.dueDate, note: i.note, autopay: i.autopay, link: `/i/${i.token}` })),
      cards: cards.map((k) => ({ brand: k.brand, last4: k.last4, expMonth: k.expMonth, expYear: k.expYear })),
      pets: petRows,
      addons: b.careTypes.includes("scoop") ? (await db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.careType, "scoop"), eq(services.active, true), eq(services.bookableOnline, true))))
        .filter((s) => s.isAddon).map((s) => ({ id: s.id, name: s.name, description: s.description, price: Math.min(...Object.values(s.price as Record<string, number>)) })) : [],
    });
  });

  /** Contact and yard details the customer can change themselves. */
  r.patch("/me/account/:slug", async (c) => {
    const p = await body(c, z.object({
      phone: z.string().trim().max(30).nullable(), gateCode: z.string().trim().max(60).nullable(), accessNotes: z.string().max(2000), marketingOptIn: z.boolean(),
    }).partial());
    const { cl } = await mine(c.get("user").id, c.req.param("slug"));
    if (!cl) throw notFound("Account");
    await db.update(clients).set(p).where(eq(clients.id, cl.id));
    return c.json({ ok: true });
  });

  /** Yard add-ons (deodorizer and the like) the customer can add to their next visit. */
  r.post("/me/account/:slug/addons", async (c) => {
    const p = await body(c, z.object({ serviceId: z.string().uuid() }));
    const { b, cl } = await mine(c.get("user").id, c.req.param("slug"));
    if (!cl) throw notFound("Account");
    const svc = await db.query.services.findFirst({ where: and(eq(services.id, p.serviceId), eq(services.businessId, b.id), eq(services.active, true)) });
    if (!svc || svc.careType !== "scoop" || (svc.frequency && !svc.isAddon)) throw new HttpError(400, "That add-on isn't available.", "bad_service");
    const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
    const [next] = await db.select().from(appointments).where(and(eq(appointments.clientId, cl.id), eq(appointments.careType, "scoop"), inArray(appointments.status, ["requested", "confirmed"]), gte(appointments.checkIn, today))).orderBy(asc(appointments.checkIn)).limit(1);
    if (!next) throw new HttpError(409, "You don't have a yard visit coming up to add it to.", "no_visit");
    const have = await db.query.appointmentItems.findFirst({ where: and(eq(appointmentItems.appointmentId, next.id), eq(appointmentItems.serviceId, svc.id)) });
    if (have) return c.json({ date: next.checkIn, already: true });
    const price = Math.min(...Object.values(svc.price as Record<string, number>));
    await db.transaction(async (tx) => {
      await tx.insert(appointmentItems).values({ appointmentId: next.id, petId: null, serviceId: svc.id, name: svc.name, unitPrice: price, quantity: 1, amount: price });
      await tx.update(appointments).set({ subtotal: sql`${appointments.subtotal} + ${price}`, updatedAt: new Date() }).where(eq(appointments.id, next.id));
    });
    // Counts as a won cross-sell when an offer for this add-on went out.
    await db.insert(sentNotifications).values({ businessId: b.id, key: `xsell-won:scoop_addon:${cl.id}:${next.id}` }).onConflictDoNothing();
    await notifyStaff(deps, b.id, "Add-on booked", `${cl.firstName} ${cl.lastName}`.trim() + ` added ${svc.name} to their ${next.checkIn} visit.`, { data: { clientId: cl.id, kind: "addon" } }).catch(() => 0);
    return c.json({ date: next.checkIn, already: false }, 201);
  });

  /** Called after the card form saves: retries any auto-billed invoice that failed. */
  r.post("/me/account/:slug/card/saved", async (c) => {
    const { b, cl } = await mine(c.get("user").id, c.req.param("slug"));
    if (!cl) throw notFound("Account");
    const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
    return c.json({ paid: await retryClientAutopay(deps, b, cl.id, today) });
  });

  return r;
}

/** Staff: cross-sell rules with their results. */
export function growthAutoAdmin(deps: Deps) {
  const r = new Hono<Env>();
  r.use("/:businessId/cross-sells", authed(deps), member(deps));
  r.get("/:businessId/cross-sells", can("reports.view"), async (c) => {
    const b = c.get("business");
    const [rules, report] = await Promise.all([crossSellRules(deps, b), crossSellReport(deps, b)]);
    // Only rules that fit what this business does (a scooper doesn't see the boarding offer).
    return c.json({ rules: rules.filter((x) => b.careTypes.includes(x.careType)).map((x) => ({ ...x, stats: report.find((y) => y.rule === x.rule) })), settings: settingsOf(b).crossSells });
  });
  return r;
}

/** Twilio voice webhooks for a business's own number: ring the owner, text back when nobody answers. */
export function voiceRoutes(deps: Deps) {
  const r = new Hono<Env>();
  const xml = (s: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${s}</Response>`, { headers: { "Content-Type": "text/xml" } });
  const form = async (c: { req: { parseBody: () => Promise<Record<string, unknown>> } }) => Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
  r.post("/webhooks/twilio/voice", async (c) => {
    const f = await form(c);
    if (!twilioSignatureOk(deps, "/webhooks/twilio/voice", f, c.req.header("x-twilio-signature"))) throw new HttpError(403, "Bad signature.", "bad_signature");
    return xml(await handleVoice(deps, f));
  });
  r.post("/webhooks/twilio/voice/done", async (c) => {
    const f = await form(c);
    const path = `/webhooks/twilio/voice/done${c.req.url.includes("?") ? c.req.url.slice(c.req.url.indexOf("?")) : ""}`;
    if (!twilioSignatureOk(deps, path, f, c.req.header("x-twilio-signature"))) throw new HttpError(403, "Bad signature.", "bad_signature");
    return xml(await handleVoiceDone(deps, f));
  });
  return r;
}
