import { COTTAGE_PRESETS, isIsoDate, presetFor, UNIT_KEYS } from "@furwell/core";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { appointments, businesses, clients, drops, dropItems, dropWaitlist, expenses, ingredients, pickupPlans, pickupWindows, recipes, services } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import {
  addExpense, bakeDay, bakerySettingsOf, costing, dropView, labelFor, markPaid, moneyReport, orderStep, placeOrder, priceCart, salesThisYear, shoppingList, subscribeAlerts, windowLabel, windowSlots,
} from "../services/bakery.ts";
import { startOnlinePayment } from "../services/booking.ts";
import { requireAgreements } from "./crm.ts";
import { clientForUser } from "./public.ts";

const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const uuid = z.string().uuid();
const minutes = z.number().int().min(0).max(1439);
const chosen = z.record(z.string(), z.union([z.string().max(40), z.array(z.string().max(40)).max(20)]));
const cart = {
  date: isoDate,
  windowId: uuid,
  fulfillment: z.enum(["pickup", "delivery"]).default("pickup"),
  items: z.array(z.object({ serviceId: uuid, quantity: z.number().int().min(1).max(200), chosen: chosen.optional() })).min(1).max(30),
  address: z.string().max(200).nullable().optional(),
  tip: z.number().int().min(0).max(100_000).optional(),
  dropId: uuid.nullable().optional(),
};
const details = z.record(z.string(), z.union([z.string().max(500), z.array(z.string().max(80)).max(10)])).optional();
const unit = z.enum(UNIT_KEYS as [string, ...string[]]);
const ingredientBody = z.object({
  name: z.string().min(1).max(80), purchaseQty: z.number().positive().max(100_000), purchaseUnit: unit, purchasePrice: z.number().int().min(0).max(10_000_000),
  gramsPerCup: z.number().positive().max(2000).nullable().optional(), allergens: z.array(z.string().max(30)).max(12).optional(),
  stockQty: z.number().min(0).nullable().optional(), lowStockQty: z.number().min(0).nullable().optional(),
});
const recipeBody = z.object({
  name: z.string().min(1).max(80), yieldQty: z.number().positive().max(100_000), yieldUnit: z.string().min(1).max(20), laborMin: z.number().int().min(0).max(10_000).optional(),
  lines: z.array(z.object({ ingredientId: uuid.nullable().optional(), recipeId: uuid.nullable().optional(), qty: z.number().positive().max(100_000), unit: z.string().min(1).max(20) })).max(60),
  notes: z.string().max(4000).optional(),
});
// No defaults here: a partial update must leave fields it doesn't send alone. Defaults live in the database.
const windowBody = z.object({
  name: z.string().min(1).max(60), location: z.string().max(120).optional(), weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  startMin: minutes, endMin: minutes, capacity: z.number().int().min(0).max(1000).optional(), cutoffHours: z.number().int().min(0).max(24 * 14).optional(),
  delivery: z.boolean().optional(), dropsOnly: z.boolean().optional(), active: z.boolean().optional(), sort: z.number().int().optional(),
});

/** Public: menu, pickup times, prices, orders, drops, alerts, weekly plans and the calendar feed. */
export function bakeryPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  const bySlug = async (slug: string) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, slug) });
    if (!b) throw notFound("Business");
    if (b.industry !== "baking") throw new HttpError(400, `${b.name} isn't a bakery.`, "not_bakery");
    return b;
  };

  r.get("/businesses/:slug/menu", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const s = bakerySettingsOf(b);
    const [items, wins] = await Promise.all([
      db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.careType, "event"), eq(services.active, true), eq(services.bookableOnline, true))).orderBy(asc(services.sort), asc(services.name)),
      db.select().from(pickupWindows).where(and(eq(pickupWindows.businessId, b.id), eq(pickupWindows.active, true))).orderBy(asc(pickupWindows.sort), asc(pickupWindows.startMin)),
    ]);
    // Ingredients and allergens, from the linked recipe, shown on each item.
    const labels = await Promise.all(items.map((i) => (i.recipeId ? labelFor(deps, b, i.id) : null)));
    return c.json({
      items: items.map((i, k) => ({ id: i.id, name: i.name, description: i.description, category: i.category, price: i.price.medium, photoUrl: i.photoUrl, isAddon: i.isAddon, options: i.options, rules: i.rules, dailyLimit: i.dailyLimit, customQuote: i.customQuote, subscribable: i.subscribable, ingredients: labels[k]?.ingredients ?? null, contains: labels[k]?.contains ?? null })),
      windows: wins.filter((w) => !w.dropsOnly).map((w) => ({ id: w.id, name: w.name, location: w.location, weekdays: w.weekdays, label: windowLabel(w), delivery: w.delivery, cutoffHours: w.cutoffHours })),
      terms: { tipsEnabled: s.tipsEnabled, deliveryEnabled: s.deliveryEnabled, serviceFeePct: s.serviceFeePct, payInFull: s.payInFull, depositPct: b.settings.depositPct, taxPct: s.taxPct },
    });
  });

  r.get("/businesses/:slug/pickup-times", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const q = query(c, z.object({ from: isoDate, days: z.coerce.number().int().min(1).max(60).default(14), dropId: uuid.optional(), fulfillment: z.enum(["pickup", "delivery"]).optional() }));
    return c.json({ times: await windowSlots(deps, b, { ...q, publicOnly: true }) });
  });

  r.post("/businesses/:slug/cart", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object(cart));
    const q = await priceCart(deps, b, p, { publicOnly: true });
    return c.json({ quote: { ...q, window: windowLabel(q.window), drop: undefined, where: undefined } });
  });

  r.get("/businesses/:slug/drops", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const now = deps.now?.() ?? new Date();
    const rows = await db.select().from(drops).where(and(eq(drops.businessId, b.id), eq(drops.published, true), sql`${drops.closesAt} > ${new Date(now.getTime() - 86_400_000).toISOString()}::timestamptz`)).orderBy(asc(drops.opensAt)).limit(6);
    return c.json({ drops: await Promise.all(rows.map((d) => dropView(deps, b, d))) });
  });

  r.post("/businesses/:slug/alerts", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object({ name: z.string().min(1).max(80), phone: z.string().min(7).max(30) }));
    await subscribeAlerts(deps, b, p);
    return c.json({ ok: true }, 201);
  });

  /** iCal feed of orders, for Google Calendar, Apple Calendar or Outlook. The token is the only key. */
  r.get("/calendars/:token{.+\\.ics}", async (c) => {
    const token = c.req.param("token").replace(/\.ics$/, "");
    if (token.length < 16) throw notFound("Calendar");
    const b = await db.query.businesses.findFirst({ where: sql`${businesses.settings}->'baking'->>'icalToken' = ${token}` });
    if (!b) throw notFound("Calendar");
    const since = new Date((deps.now?.() ?? new Date()).getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
    const rows = await db.select({ a: appointments, c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId))
      .where(and(eq(appointments.businessId, b.id), eq(appointments.careType, "event"), sql`${appointments.checkIn} >= ${since}`, sql`${appointments.status} not in ('cancelled','no_show')`)).limit(1000);
    const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const esc = (t: string) => t.replace(/[\\,;]/g, (m) => `\\${m}`).replace(/\n/g, "\\n");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Furwell//Orders//EN", `X-WR-CALNAME:${esc(`${b.name} orders`)}`];
    for (const { a, c: cl } of rows) {
      const start = a.startsAt ?? new Date(`${a.checkIn}T12:00:00Z`);
      const end = a.endsAt ?? new Date(start.getTime() + 3_600_000);
      lines.push("BEGIN:VEVENT", `UID:${a.id}@furwell`, `DTSTAMP:${stamp(a.updatedAt)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
        `SUMMARY:${esc(`${a.fulfillment === "delivery" ? "Delivery" : "Pickup"}: ${cl.firstName} ${cl.lastName}`.trim())} (${a.ref})`, `DESCRIPTION:${esc(`Total $${(a.subtotal / 100).toFixed(2)}${a.customerNotes ? `\n${a.customerNotes}` : ""}`)}`, "END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return c.body(lines.join("\r\n"), 200, { "content-type": "text/calendar; charset=utf-8" });
  });

  const me = new Hono<Env>();
  me.use("*", authed(deps));
  me.post("/businesses/:slug/orders", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object({ ...cart, via: z.enum(["marketplace", "booking_link"]).default("booking_link"), details, notes: z.string().max(2000).optional(), phone: z.string().max(30).optional(), payOnline: z.boolean().default(false) }));
    let client = await clientForUser(db, b.id, c.get("user"), p.via);
    if (p.phone && p.phone !== client.phone) [client] = await db.update(clients).set({ phone: p.phone }).where(eq(clients.id, client.id)).returning() as [typeof client];
    await requireAgreements(deps, b.id, client.id, "event");
    const res = await placeOrder(deps, b, { ...p, clientId: client.id, source: p.via, createdByUserId: c.get("user").id });
    const payment = p.payOnline && res.appointment.depositDue > 0 ? await startOnlinePayment(deps, b, res.appointment) : null;
    return c.json({ ...res, payment }, 201);
  });
  me.post("/businesses/:slug/drops/:dropId/waitlist", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object({ serviceId: uuid }));
    const d = await db.query.drops.findFirst({ where: and(eq(drops.id, c.req.param("dropId")), eq(drops.businessId, b.id)) });
    if (!d) throw notFound("Drop");
    const client = await clientForUser(db, b.id, c.get("user"), "booking_link");
    await db.insert(dropWaitlist).values({ dropId: d.id, serviceId: p.serviceId, clientId: client.id }).onConflictDoNothing();
    return c.json({ ok: true }, 201);
  });
  me.post("/businesses/:slug/pickup-plans", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const p = await body(c, z.object({ serviceId: uuid, quantity: z.number().int().min(1).max(20).default(1), chosen: chosen.default({}), windowId: uuid, frequency: z.enum(["weekly", "biweekly"]), startDate: isoDate, phone: z.string().max(30).optional() }));
    let client = await clientForUser(db, b.id, c.get("user"), "booking_link");
    if (p.phone && p.phone !== client.phone) [client] = await db.update(clients).set({ phone: p.phone }).where(eq(clients.id, client.id)).returning() as [typeof client];
    await requireAgreements(deps, b.id, client.id, "event");
    return c.json({ plan: await createPlan(deps, b, client.id, p, true) }, 201);
  });
  r.route("/me", me);
  return r;
}

async function createPlan(deps: Deps, b: typeof businesses.$inferSelect, clientId: string, p: { serviceId: string; quantity: number; chosen: Record<string, string | string[]>; windowId: string; frequency: "weekly" | "biweekly"; startDate: string }, publicOnly: boolean) {
  const svc = await deps.db.query.services.findFirst({ where: and(eq(services.id, p.serviceId), eq(services.businessId, b.id)) });
  if (!svc || (publicOnly && !svc.subscribable)) throw new HttpError(400, "That item isn't offered as a weekly pickup.", "not_subscribable");
  const w = await deps.db.query.pickupWindows.findFirst({ where: and(eq(pickupWindows.id, p.windowId), eq(pickupWindows.businessId, b.id)) });
  if (!w) throw new HttpError(400, "Pick a pickup time.", "bad_window");
  const { priceOptions } = await import("@furwell/core");
  const o = priceOptions(svc.options, svc.rules, p.chosen);
  if (!o.ok) throw new HttpError(400, o.error, "bad_options");
  const [row] = await deps.db.insert(pickupPlans).values({ businessId: b.id, clientId, serviceId: svc.id, quantity: p.quantity, chosen: p.chosen, windowId: w.id, frequency: p.frequency, startDate: p.startDate, pricePerPickup: (svc.price.medium + o.extra) * p.quantity }).returning();
  const { runPickupPlans } = await import("../services/bakery.ts");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(deps.now?.() ?? new Date());
  await runPickupPlans(deps, b, today);
  return row!;
}

/** Staff: orders and the bake list, pickup windows, settings, costing, labels, drops, money, weekly plans. */
export function bakeryAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  const own = <T extends { businessId: string }>(row: T | undefined, bid: string, what: string) => { if (!row || row.businessId !== bid) throw notFound(what); return row; };

  /* orders */
  r.get("/:businessId/bakery/day", can("calendar.view"), async (c) => c.json(await bakeDay(deps, c.get("business"), query(c, z.object({ date: isoDate })).date)));
  r.get("/:businessId/bakery/times", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, days: z.coerce.number().int().min(1).max(60).default(14), dropId: uuid.optional(), fulfillment: z.enum(["pickup", "delivery"]).optional() }));
    return c.json({ times: await windowSlots(deps, c.get("business"), { ...q, publicOnly: false }) });
  });
  r.post("/:businessId/bakery/cart", can("calendar.manage"), async (c) => {
    const q = await priceCart(deps, c.get("business"), await body(c, z.object({ ...cart, force: z.boolean().default(false) })), { publicOnly: false, force: true });
    return c.json({ quote: { ...q, window: windowLabel(q.window), drop: undefined, where: undefined } });
  });
  /** Phone orders. Staff can go past a full window or a daily limit when they choose to. */
  r.post("/:businessId/bakery/orders", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ ...cart, clientId: uuid, details, notes: z.string().max(2000).optional(), force: z.boolean().default(false) }));
    return c.json(await placeOrder(deps, c.get("business"), { ...p, source: "staff", createdByUserId: c.get("user").id }), 201);
  });
  r.post("/:businessId/bakery/orders/:id/step", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ step: z.enum(["ready", "on_way", "picked_up", "delivered"]) }));
    return c.json({ appointment: await orderStep(deps, c.get("business"), c.req.param("id"), p.step) });
  });
  r.post("/:businessId/bakery/orders/:id/paid", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ method: z.enum(["cash", "venmo", "zelle", "cash_app", "paypal", "check", "other"]), amount: z.number().int().positive().optional() }));
    return c.json({ appointment: await markPaid(deps, c.get("business"), c.req.param("id"), p.method, p.amount) });
  });
  r.get("/:businessId/bakery/shopping", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate }));
    return c.json({ items: await shoppingList(deps, c.get("business"), q.from, q.to) });
  });

  /* pickup windows */
  r.get("/:businessId/bakery/windows", can("calendar.view"), async (c) => c.json({ windows: await db.select().from(pickupWindows).where(eq(pickupWindows.businessId, c.get("business").id)).orderBy(asc(pickupWindows.sort), asc(pickupWindows.startMin)) }));
  r.post("/:businessId/bakery/windows", can("business.manage"), async (c) => {
    const p = await body(c, windowBody);
    if (p.endMin <= p.startMin) throw new HttpError(400, "The window has to end after it starts.", "bad_window");
    const [row] = await db.insert(pickupWindows).values({ ...p, businessId: c.get("business").id }).returning();
    return c.json({ window: row }, 201);
  });
  r.patch("/:businessId/bakery/windows/:id", can("business.manage"), async (c) => {
    const p = await body(c, windowBody.partial());
    const cur = own(await db.query.pickupWindows.findFirst({ where: eq(pickupWindows.id, c.req.param("id")) }), c.get("business").id, "Pickup time");
    if ((p.endMin ?? cur.endMin) <= (p.startMin ?? cur.startMin)) throw new HttpError(400, "The window has to end after it starts.", "bad_window");
    const [row] = await db.update(pickupWindows).set(p).where(eq(pickupWindows.id, c.req.param("id"))).returning();
    return c.json({ window: row });
  });

  /* settings, cottage food, sales cap */
  r.get("/:businessId/bakery/settings", can("calendar.view"), async (c) => {
    const b = c.get("business");
    const s = bakerySettingsOf(b);
    return c.json({ settings: s, presets: COTTAGE_PRESETS, preset: presetFor(s.state), sales: await salesThisYear(deps, b), icalUrl: s.icalToken ? `${deps.config.apiUrl.replace(/\/$/, "")}/public/calendars/${s.icalToken}.ics` : null });
  });
  r.put("/:businessId/bakery/settings", can("business.manage"), async (c) => {
    const p = await body(c, z.object({
      laborRate: z.number().int().min(0).max(100_000), overheadPct: z.number().min(0).max(200), targetMarginPct: z.number().min(0).max(95),
      state: z.string().max(2), cottage: z.boolean(), labelStatement: z.string().max(300), salesCap: z.number().int().min(0).max(1_000_000_000), labelDate: z.boolean(),
      payInFull: z.boolean(), tipsEnabled: z.boolean(), serviceFeePct: z.number().min(0).max(10), deliveryEnabled: z.boolean(),
      taxPct: z.number().min(0).max(20), taxRates: z.array(z.object({ zip: z.string().regex(/^\d{1,5}$/), pct: z.number().min(0).max(20) })).max(200),
      resetIcal: z.boolean(),
    }).partial());
    const b = c.get("business");
    const { resetIcal, ...rest } = p;
    const baking = { ...(b.settings.baking ?? {}), ...rest, ...(resetIcal || !b.settings.baking?.icalToken ? { icalToken: randomBytes(18).toString("base64url") } : {}) };
    // Choosing a state fills in its statement and cap the first time; the baker can change both.
    const preset = rest.state ? presetFor(rest.state) : null;
    if (preset && rest.labelStatement === undefined && !b.settings.baking?.labelStatement && preset.statement) baking.labelStatement = preset.statement;
    if (preset && rest.salesCap === undefined && !b.settings.baking?.salesCap && preset.salesCap) baking.salesCap = preset.salesCap;
    const settings = { ...b.settings, baking };
    await db.update(businesses).set({ settings }).where(eq(businesses.id, b.id));
    return c.json({ settings: bakerySettingsOf({ settings }) });
  });

  /* costing */
  r.get("/:businessId/bakery/costing", can("catalog.manage"), async (c) => c.json(await costing(deps, c.get("business"))));
  r.post("/:businessId/bakery/ingredients", can("catalog.manage"), async (c) => {
    const [row] = await db.insert(ingredients).values({ ...(await body(c, ingredientBody)), businessId: c.get("business").id }).returning();
    return c.json({ ingredient: row }, 201);
  });
  r.patch("/:businessId/bakery/ingredients/:id", can("catalog.manage"), async (c) => {
    own(await db.query.ingredients.findFirst({ where: eq(ingredients.id, c.req.param("id")) }), c.get("business").id, "Ingredient");
    const [row] = await db.update(ingredients).set(await body(c, ingredientBody.partial())).where(eq(ingredients.id, c.req.param("id"))).returning();
    return c.json({ ingredient: row });
  });
  r.delete("/:businessId/bakery/ingredients/:id", can("catalog.manage"), async (c) => {
    own(await db.query.ingredients.findFirst({ where: eq(ingredients.id, c.req.param("id")) }), c.get("business").id, "Ingredient");
    const used = (await db.select().from(recipes).where(eq(recipes.businessId, c.get("business").id))).filter((r) => r.lines.some((l) => l.ingredientId === c.req.param("id")));
    if (used.length) throw new HttpError(400, `Used in ${used.map((x) => x.name).join(", ")}. Remove it there first.`, "in_use");
    await db.delete(ingredients).where(eq(ingredients.id, c.req.param("id")));
    return c.json({ ok: true });
  });
  const checkLines = async (bid: string, lines: z.infer<typeof recipeBody>["lines"]) => {
    const ingIds = lines.map((l) => l.ingredientId).filter((x): x is string => !!x);
    const recIds = lines.map((l) => l.recipeId).filter((x): x is string => !!x);
    if (lines.some((l) => !l.ingredientId === !l.recipeId)) throw new HttpError(400, "Each line is an ingredient or a sub-recipe.", "bad_line");
    if (ingIds.length && (await db.select({ id: ingredients.id }).from(ingredients).where(and(eq(ingredients.businessId, bid), inArray(ingredients.id, ingIds)))).length !== new Set(ingIds).size) throw new HttpError(400, "Unknown ingredient.", "bad_line");
    if (recIds.length && (await db.select({ id: recipes.id }).from(recipes).where(and(eq(recipes.businessId, bid), inArray(recipes.id, recIds)))).length !== new Set(recIds).size) throw new HttpError(400, "Unknown sub-recipe.", "bad_line");
  };
  r.post("/:businessId/bakery/recipes", can("catalog.manage"), async (c) => {
    const p = await body(c, recipeBody);
    await checkLines(c.get("business").id, p.lines);
    const [row] = await db.insert(recipes).values({ ...p, businessId: c.get("business").id }).returning();
    return c.json({ recipe: row }, 201);
  });
  r.patch("/:businessId/bakery/recipes/:id", can("catalog.manage"), async (c) => {
    const p = await body(c, recipeBody.partial());
    own(await db.query.recipes.findFirst({ where: eq(recipes.id, c.req.param("id")) }), c.get("business").id, "Recipe");
    if (p.lines) await checkLines(c.get("business").id, p.lines);
    if (p.lines?.some((l) => l.recipeId === c.req.param("id"))) throw new HttpError(400, "A recipe can't use itself.", "bad_line");
    const [row] = await db.update(recipes).set(p).where(eq(recipes.id, c.req.param("id"))).returning();
    return c.json({ recipe: row });
  });
  r.delete("/:businessId/bakery/recipes/:id", can("catalog.manage"), async (c) => {
    own(await db.query.recipes.findFirst({ where: eq(recipes.id, c.req.param("id")) }), c.get("business").id, "Recipe");
    await db.update(services).set({ recipeId: null }).where(and(eq(services.businessId, c.get("business").id), eq(services.recipeId, c.req.param("id"))));
    await db.delete(recipes).where(eq(recipes.id, c.req.param("id")));
    return c.json({ ok: true });
  });
  /** AI reads a pasted recipe (or text from a recipe card photo) into lines, matching your ingredients. Saved as a draft for you to check. */
  r.post("/:businessId/bakery/recipes/import", can("catalog.manage"), async (c) => {
    const p = await body(c, z.object({ text: z.string().min(10).max(8000) }));
    const b = c.get("business");
    const { useAi } = await import("../services/byo-ai.ts");
    const { ai } = await useAi(deps, b);
    const ings = await db.select().from(ingredients).where(eq(ingredients.businessId, b.id));
    const res = await ai.create({
      speed: "fast", max_tokens: 1500,
      system: [
        "You turn a baking recipe into structured data. Use only what's in the text; don't add ingredients.",
        `Units must be one of: ${UNIT_KEYS.join(", ")}. Convert fractions to decimals. Eggs and similar are "each".`,
        "Match each ingredient to an existing one by name when it's clearly the same (use its id); otherwise give a new name.",
        'Reply with JSON only: {"name":"","yieldQty":0,"yieldUnit":"pieces","laborMin":0,"lines":[{"ingredientId":null,"name":"","qty":0,"unit":"g"}]}',
      ].join("\n"),
      messages: [{ role: "user", content: JSON.stringify({ recipe: p.text, existingIngredients: ings.map((i) => ({ id: i.id, name: i.name })) }) }],
    });
    const text = res.content.filter((x) => x.type === "text").map((x) => (x as { text: string }).text).join("");
    let j: { name?: string; yieldQty?: number; yieldUnit?: string; laborMin?: number; lines?: { ingredientId?: string | null; name?: string; qty?: number; unit?: string }[] };
    try { j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch { throw new HttpError(502, "Couldn't read that recipe. Try pasting just the ingredient list.", "ai_bad_reply"); }
    const lines = (j.lines ?? []).filter((l) => l.qty && l.qty > 0 && l.unit && UNIT_KEYS.includes(l.unit)).map((l) => ({ ...l, ingredientId: ings.some((i) => i.id === l.ingredientId) ? l.ingredientId : null }));
    return c.json({ draft: { name: (j.name ?? "Imported recipe").slice(0, 80), yieldQty: j.yieldQty && j.yieldQty > 0 ? j.yieldQty : 1, yieldUnit: j.yieldUnit ?? "pieces", laborMin: Math.max(0, Math.round(j.laborMin ?? 0)), lines } });
  });

  /* labels */
  r.get("/:businessId/bakery/labels/:serviceId", can("calendar.view"), async (c) => c.json({ label: await labelFor(deps, c.get("business"), c.req.param("serviceId"), query(c, z.object({ date: isoDate.optional() })).date) }));

  /* drops */
  r.get("/:businessId/bakery/drops", can("calendar.view"), async (c) => {
    const b = c.get("business");
    const rows = await db.select().from(drops).where(eq(drops.businessId, b.id)).orderBy(desc(drops.opensAt)).limit(50);
    const [fans] = await db.select({ n: sql<number>`count(*)::int` }).from(clients).where(and(eq(clients.businessId, b.id), sql`'drop_alerts' = any(${clients.tags})`, eq(clients.smsOptOut, false)));
    return c.json({ drops: await Promise.all(rows.map((d) => dropView(deps, b, d))), subscribers: fans?.n ?? 0 });
  });
  const dropBody = z.object({
    name: z.string().min(1).max(80), description: z.string().max(2000).default(""), coverUrl: z.string().url().max(500).nullable().optional(),
    opensAt: z.string().datetime({ offset: true }), closesAt: z.string().datetime({ offset: true }), pickupDate: isoDate, windowIds: z.array(uuid).min(1).max(10),
    perCustomer: z.number().int().min(0).max(100).default(0), published: z.boolean().default(true),
    items: z.array(z.object({ serviceId: uuid, quantity: z.number().int().min(0).max(10_000) })).min(1).max(40),
  });
  const saveDrop = async (bid: string, p: z.infer<typeof dropBody>, id?: string) => {
    if (Date.parse(p.closesAt) <= Date.parse(p.opensAt)) throw new HttpError(400, "Orders have to close after they open.", "bad_dates");
    const ws = await db.select().from(pickupWindows).where(and(eq(pickupWindows.businessId, bid), inArray(pickupWindows.id, p.windowIds)));
    if (ws.length !== new Set(p.windowIds).size) throw new HttpError(400, "Unknown pickup time.", "bad_window");
    const svc = await db.select({ id: services.id }).from(services).where(and(eq(services.businessId, bid), inArray(services.id, p.items.map((i) => i.serviceId))));
    if (svc.length !== new Set(p.items.map((i) => i.serviceId)).size) throw new HttpError(400, "Unknown item.", "bad_item");
    const { items, opensAt, closesAt, ...rest } = p;
    return db.transaction(async (tx) => {
      const values = { ...rest, opensAt: new Date(opensAt), closesAt: new Date(closesAt) };
      const [row] = id ? await tx.update(drops).set(values).where(eq(drops.id, id)).returning() : await tx.insert(drops).values({ ...values, businessId: bid }).returning();
      await tx.delete(dropItems).where(eq(dropItems.dropId, row!.id));
      await tx.insert(dropItems).values(items.map((i, k) => ({ dropId: row!.id, serviceId: i.serviceId, quantity: i.quantity, sort: k })));
      return row!;
    });
  };
  r.post("/:businessId/bakery/drops", can("business.manage"), async (c) => {
    const b = c.get("business");
    return c.json({ drop: await dropView(deps, b, await saveDrop(b.id, await body(c, dropBody))) }, 201);
  });
  r.put("/:businessId/bakery/drops/:id", can("business.manage"), async (c) => {
    const b = c.get("business");
    own(await db.query.drops.findFirst({ where: eq(drops.id, c.req.param("id")) }), b.id, "Drop");
    return c.json({ drop: await dropView(deps, b, await saveDrop(b.id, await body(c, dropBody), c.req.param("id"))) });
  });

  /* money */
  r.get("/:businessId/bakery/money", can("reports.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate }));
    return c.json(await moneyReport(deps, c.get("business"), q.from, q.to));
  });
  r.post("/:businessId/bakery/expenses", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ date: isoDate, amount: z.number().int().positive().max(100_000_000), category: z.string().min(1).max(40).default("Ingredients"), note: z.string().max(300).optional(), ingredientId: uuid.nullable().optional(), qty: z.number().positive().nullable().optional() }));
    return c.json({ expense: await addExpense(deps, c.get("business"), p) }, 201);
  });
  r.delete("/:businessId/bakery/expenses/:id", can("business.manage"), async (c) => {
    own(await db.query.expenses.findFirst({ where: eq(expenses.id, c.req.param("id")) }), c.get("business").id, "Expense");
    await db.delete(expenses).where(eq(expenses.id, c.req.param("id")));
    return c.json({ ok: true });
  });

  /* weekly pickup plans */
  r.get("/:businessId/bakery/plans", can("clients.view"), async (c) => {
    const rows = await db.select({ p: pickupPlans, c: { firstName: clients.firstName, lastName: clients.lastName, phone: clients.phone }, s: { name: services.name }, w: pickupWindows })
      .from(pickupPlans).innerJoin(clients, eq(clients.id, pickupPlans.clientId)).innerJoin(services, eq(services.id, pickupPlans.serviceId)).innerJoin(pickupWindows, eq(pickupWindows.id, pickupPlans.windowId))
      .where(eq(pickupPlans.businessId, c.get("business").id)).orderBy(desc(pickupPlans.createdAt));
    return c.json({ plans: rows.map((x) => ({ ...x.p, client: x.c, item: x.s.name, window: `${x.w.name} · ${windowLabel(x.w)}` })) });
  });
  r.post("/:businessId/bakery/plans", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ clientId: uuid, serviceId: uuid, quantity: z.number().int().min(1).max(50).default(1), chosen: chosen.default({}), windowId: uuid, frequency: z.enum(["weekly", "biweekly"]), startDate: isoDate }));
    const b = c.get("business");
    own(await db.query.clients.findFirst({ where: eq(clients.id, p.clientId) }), b.id, "Client");
    return c.json({ plan: await createPlan(deps, b, p.clientId, p, false) }, 201);
  });
  r.patch("/:businessId/bakery/plans/:id", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ status: z.enum(["active", "paused", "cancelled"]) }));
    own(await db.query.pickupPlans.findFirst({ where: eq(pickupPlans.id, c.req.param("id")) }), c.get("business").id, "Plan");
    const [row] = await db.update(pickupPlans).set(p).where(eq(pickupPlans.id, c.req.param("id"))).returning();
    // Pausing or cancelling drops future orders that haven't been paid.
    if (p.status !== "active") await db.update(appointments).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: `business: plan ${p.status}` })
      .where(and(eq(appointments.pickupPlanId, row!.id), sql`${appointments.checkIn} > ${new Intl.DateTimeFormat("en-CA", { timeZone: c.get("business").timezone }).format(deps.now?.() ?? new Date())}`, eq(appointments.amountPaid, 0), sql`${appointments.status} in ('confirmed','requested')`));
    return c.json({ plan: row });
  });
  return r;
}
