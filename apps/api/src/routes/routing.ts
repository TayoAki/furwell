import { isIsoDate } from "@furwell/core";
import { and, asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { industryOf, type Question } from "@furwell/core";
import type { Deps, Env } from "../context.ts";
import { pets, appointments, bookingDrafts, businesses, clients, recurringPlans, services, serviceZones, staff } from "../db/schema.ts";
import { notifyStaff } from "../services/push.ts";
import { requireAgreements } from "./crm.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound, query, patchOf } from "../lib/http.ts";
import type { Appointment } from "../services/booking.ts";
import { serializeAppointments } from "../services/serialize.ts";
import {
  assignVisit, completeVisit, coverage, createPlan, dayRoutes, locate, onMyWay, optimizeRoute, skipVisit, updatePlan,
} from "../services/routing.ts";

const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const uuid = z.string().uuid();
const weekday = z.number().int().min(0).max(6);
const latLng = { lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) };

const zoneBody = z.object({
  name: z.string().min(1).max(60),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  weekdays: z.array(weekday).max(7).default([]),
  zips: z.array(z.string().regex(/^\d{5}$/, "5-digit ZIP")).max(200).default([]),
  /** Either draw a circle: an address (geocoded) or a point, plus a radius. */
  centerAddress: z.string().max(200).optional(),
  centerLat: z.number().min(-90).max(90).nullable().optional(),
  centerLng: z.number().min(-180).max(180).nullable().optional(),
  radiusKm: z.number().positive().max(200).nullable().optional(),
  staffId: uuid.nullable().optional(),
  active: z.boolean().optional(),
});

/** Staff-side routing: service areas, recurring plans, daily routes and field actions (on my way, done, skip). */
export function routingAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));

  const center = async <T extends { centerAddress?: string; centerLat?: number | null; centerLng?: number | null }>(p: T): Promise<Omit<T, "centerAddress">> => {
    const { centerAddress, ...rest } = p;
    if (centerAddress && rest.centerLat == null) {
      const g = await locate(deps, { address: centerAddress });
      if (g.lat == null) throw new HttpError(400, "We couldn't find that address. Use ZIP codes or add a map key.", "geocode_failed");
      return { ...rest, centerLat: g.lat, centerLng: g.lng };
    }
    return rest;
  };
  const ownStaff = async (bid: string, id: string | null | undefined) => {
    if (!id) return;
    const s = await db.query.staff.findFirst({ where: and(eq(staff.id, id), eq(staff.businessId, bid)) });
    if (!s) throw new HttpError(400, "Unknown team member.", "bad_staff");
  };

  /* --------------------------------- service areas --------------------------------- */

  r.get("/:businessId/zones", can("calendar.view"), async (c) =>
    c.json({ zones: await db.select().from(serviceZones).where(eq(serviceZones.businessId, c.get("business").id)).orderBy(asc(serviceZones.createdAt)) }),
  );
  r.post("/:businessId/zones", can("business.manage"), async (c) => {
    const p = await center(await body(c, zoneBody));
    const bid = c.get("business").id;
    await ownStaff(bid, p.staffId);
    if (!p.zips.length && !(p.centerLat != null && p.radiusKm)) throw new HttpError(400, "Add ZIP codes or a center and radius.", "empty_zone");
    const [row] = await db.insert(serviceZones).values({ ...p, businessId: bid }).returning();
    return c.json({ zone: row }, 201);
  });
  r.patch("/:businessId/zones/:id", can("business.manage"), async (c) => {
    const p = await center(await body(c, patchOf(zoneBody)));
    const bid = c.get("business").id;
    await ownStaff(bid, p.staffId);
    const [row] = await db.update(serviceZones).set(p).where(and(eq(serviceZones.id, c.req.param("id")), eq(serviceZones.businessId, bid))).returning();
    if (!row) throw notFound("Service area");
    return c.json({ zone: row });
  });
  r.delete("/:businessId/zones/:id", can("business.manage"), async (c) => {
    await db.delete(serviceZones).where(and(eq(serviceZones.id, c.req.param("id")), eq(serviceZones.businessId, c.get("business").id)));
    return c.body(null, 204);
  });
  r.get("/:businessId/coverage", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ address: z.string().max(200).optional(), zip: z.string().max(12).optional(), clientId: uuid.optional() }));
    const bid = c.get("business").id;
    let where: { zip?: string | null; lat?: number | null; lng?: number | null } = {};
    if (q.clientId) {
      const cl = await db.query.clients.findFirst({ where: and(eq(clients.id, q.clientId), eq(clients.businessId, bid)) });
      if (!cl) throw notFound("Client");
      where = { zip: cl.zip, lat: cl.lat, lng: cl.lng };
    } else where = await locate(deps, { address: q.address, zip: q.zip });
    const cov = await coverage(deps, bid, { zip: where.zip, point: where.lat != null && where.lng != null ? { lat: where.lat, lng: where.lng } : null });
    return c.json({ served: cov.served, zones: cov.zones, weekdays: cov.weekdays, located: where.lat != null });
  });

  /* ------------------------------------- plans ------------------------------------- */

  r.get("/:businessId/plans", can("clients.view"), async (c) => {
    const q = query(c, z.object({ clientId: uuid.optional(), status: z.enum(["active", "paused", "cancelled"]).optional() }));
    const bid = c.get("business").id;
    const rows = await db
      .select({ plan: recurringPlans, client: { id: clients.id, firstName: clients.firstName, lastName: clients.lastName, address: clients.address }, service: { id: services.id, name: services.name } })
      .from(recurringPlans)
      .innerJoin(clients, eq(clients.id, recurringPlans.clientId))
      .innerJoin(services, eq(services.id, recurringPlans.serviceId))
      .where(and(eq(recurringPlans.businessId, bid), q.clientId ? eq(recurringPlans.clientId, q.clientId) : undefined, q.status ? eq(recurringPlans.status, q.status) : undefined))
      .orderBy(desc(recurringPlans.createdAt));
    return c.json({ plans: rows.map((x) => ({ ...x.plan, client: x.client, service: x.service })) });
  });
  r.post("/:businessId/plans", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({
      clientId: uuid, serviceId: uuid, dogCount: z.number().int().min(1).max(20), startDate: isoDate.optional(),
      weekdays: z.array(weekday).max(7).optional(), staffId: uuid.nullable().optional(), pricePerVisit: z.number().int().min(0).optional(), notes: z.string().max(2000).optional(),
      billing: z.enum(["per_visit", "monthly", "manual"]).optional(),
    }));
    await ownStaff(c.get("business").id, p.staffId);
    return c.json({ plan: await createPlan(deps, c.get("business"), { ...p, source: "staff" }) }, 201);
  });
  r.patch("/:businessId/plans/:id", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({
      status: z.enum(["active", "paused", "cancelled"]), staffId: uuid.nullable(), weekdays: z.array(weekday).max(7),
      dogCount: z.number().int().min(1).max(20), pricePerVisit: z.number().int().min(0), notes: z.string().max(2000), endDate: isoDate.nullable(),
      billing: z.enum(["per_visit", "monthly", "manual"]), cancelReason: z.string().max(300),
    }).partial());
    const b = c.get("business");
    await ownStaff(b.id, p.staffId);
    const plan = await db.query.recurringPlans.findFirst({ where: and(eq(recurringPlans.id, c.req.param("id")), eq(recurringPlans.businessId, b.id)) });
    if (!plan) throw notFound("Plan");
    return c.json({ plan: await updatePlan(deps, b, plan, p) });
  });

  /* ------------------------------------- routes ------------------------------------- */

  r.get("/:businessId/routes", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ date: isoDate, staffId: uuid.optional() }));
    const m = c.get("membership");
    // Groomers/techs see only their own route.
    const only = m.role === "staff" ? (m.staffId ?? "00000000-0000-0000-0000-000000000000") : q.staffId;
    return c.json(await dayRoutes(deps, c.get("business"), q.date, only));
  });
  r.post("/:businessId/routes/optimize", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ date: isoDate, staffId: uuid }));
    const m = c.get("membership");
    if (m.role === "staff" && m.staffId !== p.staffId) throw new HttpError(403, "You can only reorder your own route.", "forbidden");
    return c.json(await optimizeRoute(deps, c.get("business"), p.date, p.staffId));
  });

  /* ---------------------------------- field actions ---------------------------------- */

  const visit = async (c: { get: (k: "business" | "membership") => unknown }, id: string) => {
    const b = c.get("business") as Env["Variables"]["business"];
    const m = c.get("membership") as Env["Variables"]["membership"];
    const a = await db.query.appointments.findFirst({ where: and(eq(appointments.id, id), eq(appointments.businessId, b.id)) });
    if (!a || (m.role === "staff" && a.staffId !== m.staffId)) throw notFound("Appointment");
    return a as Appointment;
  };
  const out = async (a: Appointment, extra: Record<string, unknown> = {}) => ({ appointment: (await serializeAppointments(deps, [a]))[0], ...extra });

  r.post("/:businessId/appointments/:id/on-my-way", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ ...latLng }).partial());
    const res = await onMyWay(deps, c.get("business"), await visit(c, c.req.param("id")), p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);
    return c.json(await out(res.appointment, { etaAt: res.etaAt, minutes: res.minutes, sentVia: res.sentVia, message: res.message }));
  });
  r.post("/:businessId/appointments/:id/complete", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ proofPhotoUrl: z.string().url().max(500).nullable().optional(), note: z.string().max(1000).optional() }));
    const res = await completeVisit(deps, c.get("business"), await visit(c, c.req.param("id")), p);
    return c.json(await out(res.appointment, { sentVia: res.sentVia, message: res.message }));
  });
  r.post("/:businessId/appointments/:id/skip", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ reason: z.string().min(2).max(300) }));
    const res = await skipVisit(deps, c.get("business"), await visit(c, c.req.param("id")), p.reason);
    return c.json(await out(res.appointment, { sentVia: res.sentVia, message: res.message }));
  });
  r.post("/:businessId/appointments/:id/assign", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ staffId: uuid.nullable().optional(), date: isoDate.optional() }));
    const b = c.get("business");
    await ownStaff(b.id, p.staffId);
    return c.json(await out(await assignVisit(deps, b, await visit(c, c.req.param("id")), p)));
  });

  return r;
}

/** Customer-side yard service: check an address, then sign up for a plan. */
export function routingPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  const bySlug = async (slug: string) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, slug) });
    if (!b) throw notFound("Business");
    return b;
  };

  r.get("/businesses/:slug/coverage", async (c) => {
    const q = query(c, z.object({ address: z.string().max(200).optional(), zip: z.string().max(12).optional() }));
    const b = await bySlug(c.req.param("slug"));
    const where = await locate(deps, { address: q.address, zip: q.zip });
    const cov = await coverage(deps, b.id, { zip: where.zip, point: where.lat != null && where.lng != null ? { lat: where.lat, lng: where.lng } : null });
    return c.json({ served: cov.served, weekdays: cov.weekdays, zones: cov.zones.map((z) => z.name), located: where.lat != null });
  });

  r.post("/me/businesses/:slug/plans", authed(deps), async (c) => {
    const p = await body(c, z.object({
      via: z.enum(["marketplace", "booking_link"]).default("booking_link"),
      serviceId: uuid,
      dogCount: z.number().int().min(1).max(20),
      address: z.string().min(5).max(200),
      zip: z.string().max(12).optional(),
      gateCode: z.string().max(60).optional(),
      accessNotes: z.string().max(2000).optional(),
      phone: z.string().max(30).optional(),
      startDate: isoDate.optional(),
      weekdays: z.array(weekday).max(7).optional(),
      firstName: z.string().max(60).optional(),
      lastName: z.string().max(60).optional(),
      /** Other trades: answers to the industry's sign-up questions (packages/core/src/industries.ts), saved as access notes. */
      details: z.record(z.string().max(40), z.union([z.string().max(500), z.array(z.string().max(40)).max(10)])).optional(),
      /** Instant-site onboarding: the dogs' names and how to handle the yard. */
      dogNames: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
      yard: z.object({
        gate: z.enum(["front", "side", "back", "none"]).optional(),
        dogsOut: z.enum(["no", "yes", "sometimes"]).optional(),
        areas: z.array(z.enum(["front", "back", "side", "dog_run"])).max(4).optional(),
        disposal: z.enum(["haul_away", "trash_bin"]).optional(),
      }).optional(),
      marketingOptIn: z.boolean().optional(),
    }));
    const AREA = { front: "front yard", back: "back yard", side: "side yard", dog_run: "dog run" } as const;
    const yardLines = p.yard ? [
      p.yard.gate ? (p.yard.gate === "none" ? "No gate." : `Gate: ${p.yard.gate} of the house.`) : "",
      p.yard.dogsOut ? { no: "Dogs will be inside during visits.", yes: "Dogs will be out in the yard during visits.", sometimes: "Dogs are sometimes out in the yard." }[p.yard.dogsOut] : "",
      p.yard.areas?.length ? `Clean: ${p.yard.areas.map((a) => AREA[a]).join(", ")}.` : "",
      p.yard.disposal ? (p.yard.disposal === "haul_away" ? "Haul waste away." : "Leave bagged waste in the trash bin.") : "",
    ].filter(Boolean) : [];
    if (yardLines.length) p.accessNotes = [yardLines.join(" "), p.accessNotes].filter(Boolean).join("\n");
    const b = await bySlug(c.req.param("slug"));
    // Other trades: "Question: answer" lines from the industry's own sign-up questions, in order.
    const ind = industryOf(b.industry);
    if (p.details && ind.route) {
      const lines = ind.route.intake.flatMap((q: Question) => {
        const v = p.details![q.key];
        if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) return [];
        const label = (x: string) => q.options?.find((o: { value: string }) => o.value === x)?.label ?? x;
        return [`${q.label.replace(/\?$/, "")}: ${Array.isArray(v) ? v.map(label).join(", ") : q.type === "text" ? v : label(v)}.`];
      });
      if (lines.length) p.accessNotes = [lines.join(" "), p.accessNotes].filter(Boolean).join("\n");
    }
    const u = c.get("user");
    const where = await locate(deps, { address: p.address, zip: p.zip });
    const values = { address: p.address, zip: where.zip, lat: where.lat, lng: where.lng, gateCode: p.gateCode ?? null, accessNotes: p.accessNotes ?? "", ...(p.phone ? { phone: p.phone } : {}) };
    let cl = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.userId, u.id)) });
    if (cl) [cl] = await db.update(clients).set(values).where(eq(clients.id, cl.id)).returning();
    else {
      const name = (p.firstName ?? u.name ?? u.email.split("@")[0] ?? "").split(" ");
      [cl] = await db.insert(clients).values({ ...values, businessId: b.id, userId: u.id, email: u.email, firstName: p.firstName ?? name[0] ?? "Customer", lastName: p.lastName ?? name.slice(1).join(" "), source: p.via }).returning();
    }
    if (p.marketingOptIn !== undefined) [cl] = await db.update(clients).set({ marketingOptIn: p.marketingOptIn }).where(eq(clients.id, cl!.id)).returning();
    if (p.dogNames?.length) {
      const have = new Set((await db.select({ name: pets.name }).from(pets).where(and(eq(pets.clientId, cl!.id), eq(pets.active, true)))).map((x) => x.name.toLowerCase()));
      const add = p.dogNames.filter((n) => !have.has(n.toLowerCase()));
      if (add.length) await db.insert(pets).values(add.map((name) => ({ businessId: b.id, clientId: cl!.id, name, species: "dog" })));
    }
    await requireAgreements(deps, b.id, cl!.id, "scoop");
    await db.update(bookingDrafts).set({ bookedAt: new Date() }).where(and(eq(bookingDrafts.businessId, b.id), eq(bookingDrafts.userId, u.id)));
    const plan = await createPlan(deps, b, { clientId: cl!.id, serviceId: p.serviceId, dogCount: p.dogCount, startDate: p.startDate, weekdays: p.weekdays, source: p.via });
    const first = await db.query.appointments.findFirst({ where: eq(appointments.planId, plan.id), orderBy: asc(appointments.checkIn) });
    await deps.notify.email(u.email, `Yard service with ${b.name}`, `You're signed up. First visit: ${first?.checkIn ?? plan.startDate}. Price per visit: $${(plan.pricePerVisit / 100).toFixed(2)}.`);
    return c.json({ plan, firstVisit: first?.checkIn ?? null }, 201);
  });

  r.get("/me/plans", authed(deps), async (c) => {
    const rows = await db
      .select({ plan: recurringPlans, business: { name: businesses.name, slug: businesses.slug }, service: { name: services.name } })
      .from(recurringPlans)
      .innerJoin(clients, eq(clients.id, recurringPlans.clientId))
      .innerJoin(businesses, eq(businesses.id, recurringPlans.businessId))
      .innerJoin(services, eq(services.id, recurringPlans.serviceId))
      .where(eq(clients.userId, c.get("user").id))
      .orderBy(desc(recurringPlans.createdAt));
    return c.json({ plans: rows.map((x) => ({ ...x.plan, business: x.business, service: x.service })) });
  });

  /** Customers can pause, resume or cancel their own plan. */
  r.patch("/me/plans/:id", authed(deps), async (c) => {
    const p = await body(c, z.object({ status: z.enum(["active", "paused", "cancelled"]), reason: z.string().trim().max(300).optional() }));
    const [row] = await db.select({ plan: recurringPlans, b: businesses }).from(recurringPlans)
      .innerJoin(clients, eq(clients.id, recurringPlans.clientId)).innerJoin(businesses, eq(businesses.id, recurringPlans.businessId))
      .where(and(eq(recurringPlans.id, c.req.param("id")), eq(clients.userId, c.get("user").id)));
    if (!row) throw notFound("Plan");
    if (row.plan.status === "cancelled") throw new HttpError(409, "This plan is already cancelled.", "cancelled");
    const plan = await updatePlan(deps, row.b, row.plan, { status: p.status, cancelReason: p.reason ?? null });
    if (p.status !== row.plan.status) {
      const word = { active: "resumed", paused: "paused", cancelled: "cancelled" }[p.status];
      await notifyStaff(deps, row.b.id, `Yard plan ${word}`, `A customer ${word} their plan${p.reason ? `: "${p.reason}"` : "."}`, { data: { clientId: row.plan.clientId, kind: "plan" } }).catch(() => 0);
    }
    return c.json({ plan });
  });

  return r;
}
