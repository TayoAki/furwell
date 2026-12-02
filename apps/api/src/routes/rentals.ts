import { isIsoDate } from "@furwell/core";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { bookingDrafts, businesses, clients } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { createRental, priceRental, rentalRun, rentalSettingsOf, rentalStep, rentalStock } from "../services/rentals.ts";
import { requireAgreements } from "./crm.ts";
import { clientForUser } from "./public.ts";

const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const uuid = z.string().uuid();
const request = {
  from: isoDate,
  to: isoDate,
  items: z.array(z.object({ serviceId: uuid, quantity: z.number().int().min(1).max(500) })).min(1).max(30),
  address: z.string().min(5).max(200),
  zip: z.string().max(12).optional(),
  waiver: z.boolean().default(false),
};
const details = z.record(z.string(), z.union([z.string().max(500), z.array(z.string().max(60)).max(10)])).optional();

/** Public: what's free on a date, a price with delivery, and booking. */
export function rentalPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  const bySlug = async (slug: string) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, slug) });
    if (!b) throw notFound("Business");
    if (!b.careTypes.includes("rental")) throw new HttpError(400, `${b.name} doesn't take rental bookings.`, "care_type_unavailable");
    return b;
  };

  r.get("/businesses/:slug/rentals", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const q = query(c, z.object({ from: isoDate.optional(), to: isoDate.optional() }));
    const s = rentalSettingsOf(b);
    const terms = { deliveryBase: s.deliveryBase, deliveryFreeMiles: s.deliveryFreeMiles, deliveryPerMile: s.deliveryPerMile, deliveryMaxMiles: s.deliveryMaxMiles, damageWaiverPct: s.damageWaiverPct, depositPct: b.settings.depositPct };
    if (!q.from) return c.json({ items: (await rentalStock(deps, b, { from: "1900-01-01", to: "1900-01-01", publicOnly: true })).map((i) => ({ ...i, available: null })), terms });
    return c.json({ items: await rentalStock(deps, b, { from: q.from, to: q.to ?? q.from, publicOnly: true }), terms });
  });

  r.post("/businesses/:slug/rentals/quote", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object(request));
    const q = await priceRental(deps, b, p, { publicOnly: true });
    return c.json({ quote: { ...q, where: undefined } });
  });

  const me = new Hono<Env>();
  me.use("*", authed(deps));
  me.post("/businesses/:slug/rentals", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object({ ...request, via: z.enum(["marketplace", "booking_link"]).default("booking_link"), details, notes: z.string().max(2000).optional(), payOnline: z.boolean().default(false), phone: z.string().max(30).optional() }));
    const user = c.get("user");
    let client = await clientForUser(db, b.id, user, p.via);
    if (p.phone && p.phone !== client.phone) [client] = await db.update(clients).set({ phone: p.phone }).where(eq(clients.id, client.id)).returning() as [typeof client];
    await requireAgreements(deps, b.id, client.id, "rental");
    const res = await createRental(deps, b, { ...p, clientId: client.id, source: p.via, createdByUserId: user.id });
    await db.update(bookingDrafts).set({ bookedAt: new Date() }).where(and(eq(bookingDrafts.businessId, b.id), eq(bookingDrafts.userId, user.id)));
    await deps.notify.email(user.email, `Rental booked with ${b.name}`, `Your rental ${res.appointment.ref} for ${p.from}${p.to !== p.from ? ` to ${p.to}` : ""} is ${res.appointment.status}. Total $${(res.appointment.subtotal / 100).toFixed(2)}.`);
    return c.json(res, 201);
  });
  r.route("/me", me);
  return r;
}

/** Staff: phone bookings, the day's delivery run, crew steps and delivery settings. */
export function rentalAdmin(deps: Deps) {
  const r = new Hono<Env>();
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));

  r.get("/:businessId/rentals/stock", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate.optional() }));
    return c.json({ items: await rentalStock(deps, c.get("business"), { from: q.from, to: q.to ?? q.from }) });
  });

  r.post("/:businessId/rentals/quote", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object(request));
    const q = await priceRental(deps, c.get("business"), p, { publicOnly: false });
    return c.json({ quote: { ...q, where: undefined } });
  });

  r.post("/:businessId/rentals", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ ...request, clientId: uuid, details, notes: z.string().max(2000).optional() }));
    return c.json(await createRental(deps, c.get("business"), { ...p, source: "staff", createdByUserId: c.get("user").id }), 201);
  });

  r.get("/:businessId/rentals/run", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ date: isoDate }));
    return c.json({ stops: await rentalRun(deps, c.get("business"), q.date) });
  });

  r.post("/:businessId/rentals/:appointmentId/step", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ step: z.enum(["on_way", "delivered", "picked_up"]) }));
    return c.json({ appointment: await rentalStep(deps, c.get("business"), c.req.param("appointmentId"), p.step) });
  });

  r.put("/:businessId/rentals/settings", can("business.manage"), async (c) => {
    const p = await body(c, z.object({
      deliveryBase: z.number().int().min(0).max(100_000),
      deliveryFreeMiles: z.number().min(0).max(200),
      deliveryPerMile: z.number().int().min(0).max(10_000),
      deliveryMaxMiles: z.number().min(0).max(500),
      damageWaiverPct: z.number().min(0).max(50),
      setupFromMin: z.number().int().min(0).max(1439),
      pickupFromMin: z.number().int().min(0).max(1439),
    }).partial());
    const b = c.get("business");
    const settings = { ...b.settings, rental: { ...(b.settings.rental ?? {}), ...p } };
    await deps.db.update(businesses).set({ settings }).where(eq(businesses.id, b.id));
    return c.json({ rental: rentalSettingsOf({ settings }) });
  });
  return r;
}
