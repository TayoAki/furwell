import { addDaysIso, sizeForWeight, zonedParts, zonedToUtc } from "@furwell/core";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { appointmentItems, appointments, businesses, clients, invoices, pets } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound } from "../lib/http.ts";
import { groomingSlots } from "../services/availability.ts";
import { cancelBooking, createBooking, type Appointment } from "../services/booking.ts";
import { confirmCardLink } from "../services/checkout.ts";
import { serializeAppointments } from "../services/serialize.ts";

const uuid = z.string().uuid();

export function extrasAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));

  /* -------------------------------- card readers (Stripe Terminal) -------------------------------- */
  r.get("/:businessId/terminal/readers", can("calendar.view"), async (c) => {
    const b = c.get("business");
    return c.json({ readers: b.terminalLocationId ? await deps.payments.listReaders(b.terminalLocationId) : [] });
  });
  r.post("/:businessId/terminal/readers", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ registrationCode: z.string().min(3).max(60), label: z.string().min(1).max(60) }));
    let b = c.get("business");
    if (!b.stripeAccountId) throw new HttpError(409, "Connect Stripe in Settings first.", "stripe_not_connected");
    if (!b.terminalLocationId) {
      if (!b.address || !b.city || !b.region || !b.postalCode) throw new HttpError(400, "Add your full street address (city, state, ZIP) in Settings first. Stripe needs it for card readers.", "no_address");
      const id = await deps.payments.terminalLocation({ displayName: b.name, line1: b.address, city: b.city, state: b.region, postalCode: b.postalCode, country: b.country });
      b = (await db.update(businesses).set({ terminalLocationId: id }).where(eq(businesses.id, b.id)).returning())[0]!;
    }
    return c.json({ reader: await deps.payments.registerReader({ ...p, locationId: b!.terminalLocationId! }) }, 201);
  });
  r.post("/:businessId/terminal/readers/:readerId/cancel", can("appointments.own"), async (c) => {
    await deps.payments.cancelReader(c.req.param("readerId"));
    return c.json({ ok: true });
  });
  /** Poll after sending to a reader (or a pay link): records the payment once Stripe says it succeeded. */
  r.post("/:businessId/invoices/:id/refresh", can("appointments.own"), async (c) => {
    const b = c.get("business");
    const inv = await db.query.invoices.findFirst({ where: and(eq(invoices.id, c.req.param("id")), eq(invoices.businessId, b.id)) });
    if (!inv) throw notFound("Invoice");
    return c.json({ invoice: await confirmCardLink(deps, b, inv) });
  });

  r.delete("/:businessId/clients/:clientId/cards/:pmId", can("clients.manage"), async (c) => {
    const cl = await db.query.clients.findFirst({ where: and(eq(clients.id, c.req.param("clientId")), eq(clients.businessId, c.get("business").id)) });
    if (!cl?.stripeCustomerId || !(await deps.payments.detachCard(cl.stripeCustomerId, c.req.param("pmId")))) throw notFound("Card");
    return c.body(null, 204);
  });

  /* ------------------------------------ repeat bookings ------------------------------------ */
  /**
   * Books the same visit every N weeks: same pets, services, groomer and local time.
   * If that exact time is taken it uses the groomer's nearest open time that day, then anyone's; otherwise it skips that date.
   */
  r.post("/:businessId/appointments/:id/repeat", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ everyWeeks: z.number().int().min(1).max(26), count: z.number().int().min(1).max(26) }));
    const b = c.get("business");
    const a = await db.query.appointments.findFirst({ where: and(eq(appointments.id, c.req.param("id")), eq(appointments.businessId, b.id)) });
    if (!a) throw notFound("Appointment");
    if (a.careType === "scoop") throw new HttpError(400, "Yard service repeats through plans.", "bad_care_type");
    const items = await db.select().from(appointmentItems).where(eq(appointmentItems.appointmentId, a.id));
    const petIds = [...new Set(items.map((i) => i.petId).filter((x): x is string => !!x))];
    const serviceIds = [...new Set(items.map((i) => i.serviceId).filter((x): x is string => !!x))];
    if (a.careType === "boarding" || a.careType === "daycare") return c.json(await repeatStay(a, items, p, c.get("user").id), 201);
    const local = zonedParts(a.startsAt!, b.timezone);
    const sizes = (await db.select({ size: pets.size }).from(pets).where(inArray(pets.id, petIds))).map((x) => x.size);
    const seriesId = a.seriesId ?? a.id;
    if (!a.seriesId) await db.update(appointments).set({ seriesId }).where(eq(appointments.id, a.id));
    const created: Appointment[] = [];
    const skipped: string[] = [];
    for (let i = 1; i <= p.count; i++) {
      const date = addDaysIso(local.date, i * p.everyWeeks * 7);
      const want = zonedToUtc(date, local.minutes, b.timezone).toISOString();
      const tries: { start: string; staffId: string | null }[] = [{ start: want, staffId: a.staffId }];
      const slots = (await groomingSlots(deps, b, { date, serviceIds, sizes, publicOnly: false })).slots;
      const near = (list: typeof slots) => [...list].sort((x, y) => Math.abs(x.minutes - local.minutes) - Math.abs(y.minutes - local.minutes))[0];
      const mine = near(slots.filter((s) => a.staffId && s.staffIds.includes(a.staffId)));
      if (mine) tries.push({ start: mine.start, staffId: a.staffId });
      const anyone = near(slots);
      if (anyone) tries.push({ start: anyone.start, staffId: anyone.suggestedStaffId });
      let ok: Appointment | null = null;
      for (const t of tries) {
        try {
          ok = (await createBooking(deps, b, { careType: "grooming", clientId: a.clientId, petIds, serviceIds, start: t.start, staffId: t.staffId, source: "staff", notes: a.customerNotes, createdByUserId: c.get("user").id })).appointment as Appointment;
          break;
        } catch (e) {
          if (!(e instanceof HttpError) && !(e as { code?: string }).code) throw e;
        }
      }
      if (ok) { await db.update(appointments).set({ seriesId }).where(eq(appointments.id, ok.id)); created.push({ ...ok, seriesId }); }
      else skipped.push(date);
    }
    return c.json({ seriesId, created: await serializeAppointments(deps, created), skipped }, 201);
  });
  /** Boarding/daycare: same pets, services and length of stay, shifted N weeks at a time. Units are picked fresh each time. */
  async function repeatStay(a: typeof appointments.$inferSelect, items: (typeof appointmentItems.$inferSelect)[], p: { everyWeeks: number; count: number }, userId: string) {
    const b = (await db.query.businesses.findFirst({ where: eq(businesses.id, a.businessId) }))!;
    const petIds = [...new Set(items.map((i) => i.petId).filter((x): x is string => !!x))];
    const serviceIds = [...new Set(items.map((i) => i.serviceId).filter((x): x is string => !!x))];
    const seriesId = a.seriesId ?? a.id;
    if (!a.seriesId) await db.update(appointments).set({ seriesId }).where(eq(appointments.id, a.id));
    const created: Appointment[] = [];
    const skipped: string[] = [];
    for (let i = 1; i <= p.count; i++) {
      const shift = i * p.everyWeeks * 7;
      const checkIn = addDaysIso(a.checkIn!, shift);
      try {
        const r = await createBooking(deps, b, { careType: a.careType as "boarding" | "daycare", clientId: a.clientId, petIds, serviceIds, checkIn, checkOut: a.checkOut ? addDaysIso(a.checkOut, shift) : undefined, source: "staff", notes: a.customerNotes, createdByUserId: userId });
        await db.update(appointments).set({ seriesId }).where(eq(appointments.id, r.appointment.id));
        created.push({ ...(r.appointment as Appointment), seriesId });
      } catch (e) {
        if (!(e instanceof HttpError) && !(e as { code?: string }).code) throw e;
        skipped.push(checkIn);
      }
    }
    return { seriesId, created: await serializeAppointments(deps, created), skipped };
  }
  r.post("/:businessId/appointments/:id/cancel-series", can("calendar.manage"), async (c) => {
    const b = c.get("business");
    const a = await db.query.appointments.findFirst({ where: and(eq(appointments.id, c.req.param("id")), eq(appointments.businessId, b.id)) });
    if (!a?.seriesId) throw notFound("Repeat series");
    const after = a.startsAt ? gt(appointments.startsAt, a.startsAt) : gt(appointments.checkIn, a.checkIn!);
    const future = await db.select().from(appointments).where(and(eq(appointments.seriesId, a.seriesId), inArray(appointments.status, ["requested", "confirmed"]), after));
    for (const f of future) await cancelBooking(deps, b, f as Appointment, "business", "Repeat series cancelled");
    return c.json({ cancelled: future.length });
  });
  r.get("/:businessId/appointments/:id/series", can("calendar.view"), async (c) => {
    const b = c.get("business");
    const a = await db.query.appointments.findFirst({ where: and(eq(appointments.id, c.req.param("id")), eq(appointments.businessId, b.id)) });
    if (!a?.seriesId) return c.json({ appointments: [] });
    const rows = await db.select().from(appointments).where(eq(appointments.seriesId, a.seriesId)).orderBy(asc(appointments.startsAt), asc(appointments.checkIn));
    return c.json({ appointments: rows.map((x) => ({ id: x.id, startsAt: x.startsAt, checkIn: x.checkIn, checkOut: x.checkOut, status: x.status })) });
  });
  return r;
}

/** Customer app: manage your pets and saved cards at one business. */
export function extrasPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("/me/*", authed(deps));
  const ctx = async (slug: string, user: Env["Variables"]["user"], create: boolean) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, slug) });
    if (!b) throw notFound("Business");
    let cl = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.userId, user.id)) });
    if (!cl) {
      const byEmail = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.email, user.email)) });
      if (byEmail && !byEmail.userId) [cl] = await db.update(clients).set({ userId: user.id }).where(eq(clients.id, byEmail.id)).returning();
      else if (create) {
        const [first, ...rest] = (user.name || user.email.split("@")[0]!).split(" ");
        [cl] = await db.insert(clients).values({ businessId: b.id, userId: user.id, email: user.email, phone: user.phone, firstName: first ?? "Client", lastName: rest.join(" "), source: "booking_link" }).returning();
      }
    }
    return { b, cl: cl ?? null };
  };
  const petBody = z.object({
    name: z.string().min(1).max(60), breed: z.string().max(80).optional(), weightLb: z.number().positive().max(300).optional(),
    size: z.enum(["small", "medium", "large", "giant"]).optional(), species: z.string().min(1).max(20).optional(),
    sex: z.enum(["male", "female"]).nullable().optional(), coat: z.string().max(60).nullable().optional(), birthday: z.string().max(10).nullable().optional(),
    groomingNotes: z.string().max(2000).optional(), medicalNotes: z.string().max(2000).optional(), behaviorFlags: z.array(z.string().max(40)).max(10).optional(),
    vaccines: z.array(z.object({ name: z.string().max(60), expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })).max(20).optional(), photoUrl: z.string().url().max(500).nullable().optional(),
  });
  const shape = (p: typeof pets.$inferSelect) => ({ id: p.id, name: p.name, breed: p.breed, weightLb: p.weightLb, size: p.size, sex: p.sex, coat: p.coat, groomingNotes: p.groomingNotes, medicalNotes: p.medicalNotes, behaviorFlags: p.behaviorFlags, vaccines: p.vaccines, photoUrl: p.photoUrl });
  r.get("/me/businesses/:slug/pets", async (c) => {
    const { cl } = await ctx(c.req.param("slug"), c.get("user"), false);
    return c.json({ pets: cl ? (await db.select().from(pets).where(and(eq(pets.clientId, cl.id), eq(pets.active, true))).orderBy(asc(pets.createdAt))).map(shape) : [] });
  });
  r.post("/me/businesses/:slug/pets", async (c) => {
    const p = await body(c, petBody);
    const { b, cl } = await ctx(c.req.param("slug"), c.get("user"), true);
    const { birthday: _b, ...rest } = p;
    const [row] = await db.insert(pets).values({ ...rest, breed: p.breed ?? "", businessId: b.id, clientId: cl!.id, size: p.size ?? (p.weightLb ? sizeForWeight(p.weightLb) : "medium") }).returning();
    return c.json({ pet: shape(row!) }, 201);
  });
  const ownPet = async (c: { req: { param: (k: string) => string }; get: (k: "user") => Env["Variables"]["user"] }) => {
    const { cl } = await ctx(c.req.param("slug"), c.get("user"), false);
    const pet = cl ? await db.query.pets.findFirst({ where: and(eq(pets.id, c.req.param("id")), eq(pets.clientId, cl.id)) }) : null;
    if (!pet) throw notFound("Pet");
    return pet;
  };
  r.patch("/me/businesses/:slug/pets/:id", async (c) => {
    const p = await body(c, petBody.partial());
    const pet = await ownPet(c);
    const { birthday: _b, ...rest } = p;
    const [row] = await db.update(pets).set({ ...rest, ...(p.weightLb ? { size: sizeForWeight(p.weightLb) } : {}) }).where(eq(pets.id, pet.id)).returning();
    return c.json({ pet: shape(row!) });
  });
  r.delete("/me/businesses/:slug/pets/:id", async (c) => {
    const pet = await ownPet(c);
    await db.update(pets).set({ active: false }).where(eq(pets.id, pet.id));
    return c.body(null, 204);
  });
  /** Pre-visit intake from the customer app: appended to the visit's notes for the groomer. */
  r.post("/me/bookings/:id/intake", async (c) => {
    const p = await body(c, z.object({ text: z.string().min(1).max(3000) }));
    const [row] = await db.select({ a: appointments }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId)).where(and(eq(appointments.id, c.req.param("id")), eq(clients.userId, c.get("user").id)));
    if (!row) throw notFound("Booking");
    const [a] = await db.update(appointments).set({ customerNotes: [row.a.customerNotes, p.text].filter(Boolean).join("\n\n"), updatedAt: new Date() }).where(eq(appointments.id, row.a.id)).returning();
    return c.json({ appointment: (await serializeAppointments(deps, [a!]))[0] });
  });
  r.delete("/me/businesses/:slug/cards/:pmId", async (c) => {
    const { cl } = await ctx(c.req.param("slug"), c.get("user"), false);
    if (!cl?.stripeCustomerId || !(await deps.payments.detachCard(cl.stripeCustomerId, c.req.param("pmId")))) throw notFound("Card");
    return c.body(null, 204);
  });
  r.get("/me/businesses/:slug/cards", async (c) => {
    const { cl } = await ctx(c.req.param("slug"), c.get("user"), false);
    return c.json({ cards: cl?.stripeCustomerId ? await deps.payments.listCards(cl.stripeCustomerId) : [] });
  });
  return r;
}
