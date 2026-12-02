/**
 * Bakeries, on the event engine: an order is an appointment with careType "event" on its pickup day, tied to a
 * pickup window (and maybe a drop or a weekly plan). This file adds what bakeries need on top: pickup times with
 * cutoffs and caps, a menu with options and blocked combinations, per-item daily limits, drops with quantities and a
 * waitlist, delivery, service fee, tax by ZIP and tips, then the kitchen side: bake list, shopping list, recipe
 * costing, labels, money and the cottage food sales cap.
 */
import {
  addDaysIso, bakeNeeds, costRecipe, DEFAULT_BAKERY_SETTINGS, deliveryFee, labelIngredients, milesBetween, presetFor, priceOptions, productCost, taxFor, weekdayOf, zonedToUtc,
  type BakerySettings, type Chosen, type Ingredient as Ing, type Recipe as Rec,
} from "@furwell/core";
import { and, asc, eq, gte, inArray, isNull, lte, notInArray, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointmentItems, appointments, clients, drops, dropItems, dropWaitlist, expenses, ingredients, payments, pickupPlans, pickupWindows, recipes, services } from "../db/schema.ts";
import { newRef } from "../lib/crypto.ts";
import { HttpError, notFound, pgConflict } from "../lib/http.ts";
import { eventSettingsOf } from "./events.ts";
import { once, sendToClient } from "./messaging.ts";
import { notifyStaff } from "./push.ts";
import { rentalSettingsOf } from "./rentals.ts";
import { locate } from "./routing.ts";

const INACTIVE = ["cancelled", "no_show"] as ("cancelled" | "no_show")[];
type Db = Deps["db"];
type Window = typeof pickupWindows.$inferSelect;
type Service = typeof services.$inferSelect;
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const nowOf = (deps: Pick<Deps, "now">) => deps.now?.() ?? new Date();
const todayOf = (deps: Pick<Deps, "now">, b: Pick<Business, "timezone">) => new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(nowOf(deps));
const hm = (m: number) => `${((Math.floor(m / 60) + 11) % 12) + 1}${m % 60 ? `:${String(m % 60).padStart(2, "0")}` : ""}${m < 720 ? "am" : "pm"}`;
export const windowLabel = (w: Pick<Window, "startMin" | "endMin" | "location">) => `${hm(w.startMin)}–${hm(w.endMin)}${w.location ? `, ${w.location}` : ""}`;

export const bakerySettingsOf = (b: Pick<Business, "settings">): BakerySettings => ({ ...DEFAULT_BAKERY_SETTINGS, ...(b.settings.baking ?? {}) });

/** Orders that count (not cancelled, not a takedown). */
const live = (businessId: string) => and(eq(appointments.businessId, businessId), eq(appointments.careType, "event"), isNull(appointments.parentId), notInArray(appointments.status, INACTIVE));

/* --------------------------------- pickup times --------------------------------- */

export async function windowSlots(deps: Deps, b: Business, q: { from: string; days: number; dropId?: string | null; fulfillment?: "pickup" | "delivery"; publicOnly?: boolean }) {
  const all = await deps.db.select().from(pickupWindows).where(and(eq(pickupWindows.businessId, b.id), eq(pickupWindows.active, true))).orderBy(asc(pickupWindows.sort), asc(pickupWindows.startMin));
  const drop = q.dropId ? await deps.db.query.drops.findFirst({ where: and(eq(drops.id, q.dropId), eq(drops.businessId, b.id)) }) : null;
  const ws = all.filter((w) => (drop ? drop.windowIds.includes(w.id) : !w.dropsOnly) && (q.fulfillment ? w.delivery === (q.fulfillment === "delivery") : true));
  const ev = eventSettingsOf(b);
  const to = addDaysIso(q.from, q.days - 1);
  const [perWindow, perDay] = await Promise.all([
    deps.db.select({ windowId: appointments.windowId, day: appointments.checkIn, n: sql<number>`count(*)::int` }).from(appointments).where(and(live(b.id), gte(appointments.checkIn, q.from), lte(appointments.checkIn, to))).groupBy(appointments.windowId, appointments.checkIn),
    deps.db.select({ day: appointments.checkIn, n: sql<number>`count(*)::int` }).from(appointments).where(and(live(b.id), gte(appointments.checkIn, q.from), lte(appointments.checkIn, to))).groupBy(appointments.checkIn),
  ]);
  const now = nowOf(deps);
  const today = todayOf(deps, b);
  const out: { windowId: string; date: string; name: string; location: string; startMin: number; endMin: number; delivery: boolean; label: string; open: boolean; reason: string | null; left: number | null }[] = [];
  for (let i = 0; i < q.days; i++) {
    const date = addDaysIso(q.from, i);
    if (drop && date !== drop.pickupDate) continue;
    const dayBooked = perDay.find((x) => x.day === date)?.n ?? 0;
    for (const w of ws) {
      if (!drop && !w.weekdays.includes(weekdayOf(date))) continue;
      const booked = perWindow.find((x) => x.windowId === w.id && x.day === date)?.n ?? 0;
      const starts = zonedToUtc(date, w.startMin, b.timezone);
      let reason: string | null = null;
      if (date < today) reason = "past";
      else if (q.publicOnly !== false && starts.getTime() - w.cutoffHours * 3_600_000 <= now.getTime()) reason = "closed";
      else if (q.publicOnly !== false && date > addDaysIso(today, b.settings.maxAdvanceDays ?? 90)) reason = "too_far";
      else if (ev.blackoutDates.includes(date)) reason = "blackout";
      else if (ev.maxJobsPerDay > 0 && dayBooked >= ev.maxJobsPerDay) reason = "full";
      else if (w.capacity > 0 && booked >= w.capacity) reason = "full";
      out.push({ windowId: w.id, date, name: w.name, location: w.location, startMin: w.startMin, endMin: w.endMin, delivery: w.delivery, label: windowLabel(w), open: !reason, reason, left: w.capacity > 0 ? Math.max(0, w.capacity - booked) : null });
    }
  }
  return out;
}

/* ----------------------------------- the cart ----------------------------------- */

export interface CartItem { serviceId: string; quantity: number; chosen?: Chosen }
export interface Cart {
  date: string;
  windowId: string;
  fulfillment?: "pickup" | "delivery";
  items: CartItem[];
  address?: string | null;
  tip?: number;
  dropId?: string | null;
}

const REASON: Record<string, string> = {
  past: "That pickup time has passed.",
  closed: "Orders for that pickup time have closed. Please pick a later one.",
  too_far: "That's too far ahead to order online.",
  blackout: "We're closed that day.",
  full: "That pickup time is full. Please pick another.",
};

/** Prices and checks a cart: options and combinations, daily limits, drop stock, window rules, delivery, fees, tax. */
export async function priceCart(deps: Deps, b: Business, cart: Cart, opts: { publicOnly: boolean; clientId?: string | null; db?: Db; force?: boolean; excludeAppointmentId?: string }) {
  const db = opts.db ?? deps.db;
  const s = bakerySettingsOf(b);
  const fulfillment = cart.fulfillment ?? "pickup";
  if (!cart.items.length) throw new HttpError(400, "Your cart is empty.", "no_items");
  const w = await db.query.pickupWindows.findFirst({ where: and(eq(pickupWindows.id, cart.windowId), eq(pickupWindows.businessId, b.id)) });
  if (!w || !w.active) throw new HttpError(400, "Pick a pickup time.", "bad_window");
  if (w.delivery !== (fulfillment === "delivery")) throw new HttpError(400, fulfillment === "delivery" ? "Pick a delivery time." : "Pick a pickup time.", "bad_window");
  if (fulfillment === "delivery" && !s.deliveryEnabled) throw new HttpError(400, `${b.name} doesn't deliver right now.`, "no_delivery");
  const drop = cart.dropId ? await db.query.drops.findFirst({ where: and(eq(drops.id, cart.dropId), eq(drops.businessId, b.id)) }) : null;
  if (cart.dropId && !drop) throw notFound("Drop");
  const now = nowOf(deps);
  if (drop) {
    if (opts.publicOnly && (!drop.published || now < drop.opensAt)) throw new HttpError(400, `Orders for ${drop.name} aren't open yet.`, "drop_not_open");
    if (opts.publicOnly && now >= drop.closesAt) throw new HttpError(400, `Orders for ${drop.name} have closed.`, "drop_closed");
    if (cart.date !== drop.pickupDate || !drop.windowIds.includes(w.id)) throw new HttpError(400, "Pick one of this drop's pickup times.", "bad_window");
  } else {
    if (w.dropsOnly) throw new HttpError(400, "That pickup time is for drops only.", "bad_window");
    if (!w.weekdays.includes(weekdayOf(cart.date))) throw new HttpError(400, "There's no pickup at that time on that day.", "bad_window");
  }
  const slot = (await windowSlots(deps, b, { from: cart.date, days: 1, dropId: cart.dropId, fulfillment, publicOnly: opts.publicOnly })).find((x) => x.windowId === w.id);
  if (slot && !slot.open && !(opts.force && slot.reason !== "past")) throw new HttpError(409, REASON[slot.reason!] ?? "That time isn't available.", slot.reason === "full" ? "window_full" : `window_${slot.reason}`);

  const ids = [...new Set(cart.items.map((i) => i.serviceId))];
  const svc = await db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.careType, "event"), inArray(services.id, ids)));
  const byId = new Map(svc.map((x) => [x.id, x]));
  const dropRows = drop ? await db.select().from(dropItems).where(eq(dropItems.dropId, drop.id)) : [];
  const lines: { serviceId: string; name: string; unitPrice: number; quantity: number; amount: number; options: { labels: string[]; chosen: Chosen } }[] = [];
  for (const i of cart.items) {
    const p = byId.get(i.serviceId);
    if (!p || !p.active || (opts.publicOnly && !p.bookableOnline)) throw new HttpError(400, "One of those items isn't on the menu.", "bad_item");
    if (p.customQuote) throw new HttpError(400, `${p.name} is quoted: request a quote for it.`, "needs_quote");
    if (drop && !dropRows.some((d) => d.serviceId === p.id)) throw new HttpError(400, `${p.name} isn't in this drop.`, "bad_item");
    const o = priceOptions(p.options, p.rules, i.chosen ?? {});
    if (!o.ok) throw new HttpError(400, `${p.name}: ${o.error}`, "bad_options");
    const unit = p.price.medium + o.extra;
    lines.push({ serviceId: p.id, name: p.name, unitPrice: unit, quantity: i.quantity, amount: unit * i.quantity, options: { labels: o.labels, chosen: i.chosen ?? {} } });
  }
  if (lines.every((l) => byId.get(l.serviceId)!.isAddon)) throw new HttpError(400, "Add-ons go with another item.", "addon_only");

  // Per-item limits: daily for the menu, stock and per-customer for drops.
  const qtyIn = (id: string) => lines.filter((l) => l.serviceId === id).reduce((a, l) => a + l.quantity, 0);
  const soldOn = async (where: ReturnType<typeof and>) => db.select({ serviceId: appointmentItems.serviceId, n: sql<number>`coalesce(sum(${appointmentItems.quantity}), 0)::int` }).from(appointmentItems).innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId)).where(where).groupBy(appointmentItems.serviceId);
  const notThis = opts.excludeAppointmentId ? sql`${appointments.id} <> ${opts.excludeAppointmentId}` : undefined;
  const daily = await soldOn(and(live(b.id), eq(appointments.checkIn, cart.date), inArray(appointmentItems.serviceId, ids), notThis));
  for (const id of ids) {
    const p = byId.get(id)!;
    if (!drop && p.dailyLimit > 0 && !opts.force) {
      const left = p.dailyLimit - (daily.find((x) => x.serviceId === id)?.n ?? 0);
      if (qtyIn(id) > left) throw new HttpError(409, left > 0 ? `Only ${left} more ${p.name.toLowerCase()} can be made that day.` : `${p.name} is sold out that day.`, "sold_out");
    }
  }
  if (drop) {
    const sold = await soldOn(and(live(b.id), eq(appointments.dropId, drop.id), notThis));
    for (const d of dropRows) {
      const want = qtyIn(d.serviceId);
      if (!want || d.quantity <= 0) continue;
      const left = d.quantity - (sold.find((x) => x.serviceId === d.serviceId)?.n ?? 0);
      if (want > left && !opts.force) throw new HttpError(409, left > 0 ? `Only ${left} ${byId.get(d.serviceId)!.name.toLowerCase()} left.` : `${byId.get(d.serviceId)!.name} sold out.`, "sold_out");
    }
    if (drop.perCustomer > 0 && opts.clientId && !opts.force) {
      const [mine] = await db.select({ n: sql<number>`coalesce(sum(${appointmentItems.quantity}), 0)::int` }).from(appointmentItems).innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId)).where(and(live(b.id), eq(appointments.dropId, drop.id), eq(appointments.clientId, opts.clientId), notThis));
      const total = lines.reduce((a, l) => a + l.quantity, 0);
      if ((mine?.n ?? 0) + total > drop.perCustomer) throw new HttpError(409, `Up to ${drop.perCustomer} per customer in this drop.`, "per_customer");
    }
  }

  const subtotal = lines.reduce((a, l) => a + l.amount, 0);
  // Delivery: the rental delivery pricing (flat + per mile past the free miles, up to a max distance).
  let delivery = 0, where: { lat: number | null; lng: number | null; zip: string | null } = { lat: null, lng: null, zip: null }, miles: number | null = null;
  if (fulfillment === "delivery") {
    if (!cart.address || cart.address.trim().length < 5) throw new HttpError(400, "Add the delivery address.", "no_address");
    const rs = rentalSettingsOf(b);
    where = await locate(deps, { address: cart.address });
    delivery = rs.deliveryBase;
    if (where.lat != null && where.lng != null && b.lat != null && b.lng != null) {
      miles = Math.round(milesBetween({ lat: b.lat, lng: b.lng }, { lat: where.lat, lng: where.lng }) * 10) / 10;
      const f = deliveryFee(miles, rs);
      if (f == null) throw new HttpError(400, `${b.name} delivers up to ${rs.deliveryMaxMiles} miles away.`, "outside_area");
      delivery = f;
    }
  }
  const serviceFee = Math.round((subtotal * s.serviceFeePct) / 100);
  const taxPct = taxFor(s, fulfillment === "delivery" ? where.zip : b.postalCode);
  const tax = Math.round((subtotal * taxPct) / 100);
  const tip = s.tipsEnabled ? Math.max(0, Math.round(cart.tip ?? 0)) : 0;
  const total = subtotal + delivery + serviceFee + tax + tip;
  const deposit = s.payInFull ? total : Math.round((total * b.settings.depositPct) / 100);
  return { lines, subtotal, delivery, miles, serviceFee, taxPct, tax, tip, total, deposit, window: w, drop, where, fulfillment };
}

/** Places an order. The day lock means the last pickup spot or the last loaf can't go to two people. */
export async function placeOrder(
  deps: Deps, b: Business,
  input: Cart & { clientId: string; notes?: string; details?: Record<string, string | string[]>; source: "marketplace" | "booking_link" | "staff"; createdByUserId?: string; force?: boolean; pickupPlanId?: string },
) {
  const client = await deps.db.query.clients.findFirst({ where: and(eq(clients.id, input.clientId), eq(clients.businessId, b.id)) });
  if (!client) throw notFound("Client");
  const isPublic = input.source !== "staff";
  try {
    return await deps.db.transaction(async (tx0) => {
      const tx = tx0 as unknown as Db;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`bakery:${b.id}:${input.date}`}))`);
      const q = await priceCart(deps, b, input, { publicOnly: isPublic, clientId: client.id, db: tx, force: input.force && !isPublic });
      const [row] = await tx.insert(appointments).values({
        ref: newRef(), businessId: b.id, clientId: client.id, careType: "event",
        status: isPublic && !b.settings.autoConfirm ? "requested" : "confirmed", source: input.source, petCount: 0,
        checkIn: input.date, checkOut: input.date,
        startsAt: zonedToUtc(input.date, q.window.startMin, b.timezone), endsAt: zonedToUtc(input.date, q.window.endMin, b.timezone),
        windowId: q.window.id, dropId: q.drop?.id ?? null, fulfillment: q.fulfillment, pickupPlanId: input.pickupPlanId ?? null,
        address: q.fulfillment === "delivery" ? input.address : null, lat: q.where.lat, lng: q.where.lng, details: input.details ?? null,
        subtotal: q.total, depositDue: q.deposit, customerNotes: isPublic ? (input.notes ?? "") : "", staffNotes: isPublic ? "" : (input.notes ?? ""),
        createdByUserId: input.createdByUserId,
      }).returning();
      const extra = (name: string, amount: number) => (amount ? [{ appointmentId: row!.id, name, unitPrice: amount, quantity: 1, amount }] : []);
      await tx.insert(appointmentItems).values([
        ...q.lines.map((l) => ({ appointmentId: row!.id, serviceId: l.serviceId, name: l.name, unitPrice: l.unitPrice, quantity: l.quantity, amount: l.amount, options: l.options })),
        ...extra(q.miles != null ? `Delivery (${q.miles} mi)` : "Delivery", q.delivery), ...extra("Service fee", q.serviceFee), ...extra(`Tax (${q.taxPct}%)`, q.tax), ...extra("Tip", q.tip),
      ]);
      return { appointment: row!, quote: { ...q, window: undefined, drop: undefined, where: undefined }, window: windowLabel(q.window) };
    });
  } catch (e) {
    throw pgConflict(e) ?? e;
  }
}

/** Kitchen steps: ready (text with where/when), out for delivery, picked up / delivered. */
export async function orderStep(deps: Deps, b: Business, id: string, step: "ready" | "on_way" | "picked_up" | "delivered") {
  const a = await deps.db.query.appointments.findFirst({ where: and(eq(appointments.id, id), eq(appointments.businessId, b.id), eq(appointments.careType, "event")) });
  if (!a) throw notFound("Order");
  if (INACTIVE.includes(a.status as "cancelled")) throw new HttpError(400, "That order was cancelled.", "inactive");
  const c = (await deps.db.query.clients.findFirst({ where: eq(clients.id, a.clientId) }))!;
  const w = a.windowId ? await deps.db.query.pickupWindows.findFirst({ where: eq(pickupWindows.id, a.windowId) }) : null;
  const now = nowOf(deps);
  const due = Math.max(0, a.subtotal - a.amountPaid);
  const pay = due > 0 ? ` Balance due: ${money(due)}.` : "";
  let set: Partial<typeof appointments.$inferInsert>, text: string | null;
  if (step === "ready") {
    if (a.status === "ready") return a;
    set = { status: "ready" };
    text = a.fulfillment === "delivery" ? null : `${b.name}: your order ${a.ref} is ready!${w ? ` Pickup ${windowLabel(w)}.` : ""}${pay}`;
  } else if (step === "on_way") {
    if (a.enRouteAt) return a;
    set = { enRouteAt: now, status: "in_progress" };
    text = `${b.name}: your order is out for delivery!${pay}`;
  } else {
    if (a.completedAt) return a;
    set = { completedAt: now, status: "completed" };
    text = step === "delivered" ? `${b.name}: delivered! Enjoy.` : null;
  }
  const [row] = await deps.db.update(appointments).set({ ...set, updatedAt: now }).where(eq(appointments.id, a.id)).returning();
  if (text) await sendToClient(deps, b, c, text, { source: `order_${step}` });
  return row!;
}

/** Records a payment taken outside the card system (cash, Venmo, Zelle, Cash App, PayPal…). */
export async function markPaid(deps: Deps, b: Business, id: string, method: string, amount?: number) {
  const a = await deps.db.query.appointments.findFirst({ where: and(eq(appointments.id, id), eq(appointments.businessId, b.id)) });
  if (!a) throw notFound("Order");
  const pay = Math.min(amount ?? a.subtotal - a.amountPaid, a.subtotal - a.amountPaid);
  if (pay <= 0) throw new HttpError(400, "Nothing left to pay.", "nothing_due");
  const paid = a.amountPaid + pay;
  await deps.db.insert(payments).values({ businessId: b.id, appointmentId: a.id, kind: "charge", amount: pay, method, status: "succeeded" });
  const [row] = await deps.db.update(appointments).set({ amountPaid: paid, paymentStatus: paid >= a.subtotal ? "paid" : "deposit_paid", updatedAt: new Date() }).where(eq(appointments.id, a.id)).returning();
  return row!;
}

/* ------------------------------------ kitchen ------------------------------------ */

export async function costingData(deps: Deps, businessId: string) {
  const [ingRows, recRows] = await Promise.all([
    deps.db.select().from(ingredients).where(eq(ingredients.businessId, businessId)).orderBy(asc(ingredients.name)),
    deps.db.select().from(recipes).where(eq(recipes.businessId, businessId)).orderBy(asc(recipes.name)),
  ]);
  const ings = new Map<string, Ing>(ingRows.map((i) => [i.id, { ...i, gramsPerCup: i.gramsPerCup }]));
  const recs = new Map<string, Rec>(recRows.map((r) => [r.id, r]));
  return { ingRows, recRows, ings, recs };
}

/** Every product's cost and suggested price, every recipe's batch cost. */
export async function costing(deps: Deps, b: Business) {
  const s = bakerySettingsOf(b);
  const { ingRows, recRows, ings, recs } = await costingData(deps, b.id);
  const prods = await deps.db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.careType, "event"), eq(services.active, true))).orderBy(asc(services.sort));
  const rc = new Map(recRows.map((r) => [r.id, costRecipe(r.id, ings, recs)]));
  return {
    settings: { laborRate: s.laborRate, overheadPct: s.overheadPct, targetMarginPct: s.targetMarginPct },
    ingredients: ingRows,
    recipes: recRows.map((r) => { const c = rc.get(r.id)!; return { ...r, cost: Math.round(c.cost), perUnit: r.yieldQty > 0 ? Math.round(c.cost / r.yieldQty) : null, allergens: c.allergens, problems: c.problems }; }),
    products: prods.map((p) => {
      const r = p.recipeId ? recs.get(p.recipeId) ?? null : null;
      return { id: p.id, name: p.name, price: p.price.medium, recipeId: p.recipeId, recipeQty: p.recipeQty, laborMin: p.laborMin, packagingCost: p.packagingCost, cost: productCost({ recipeQty: p.recipeQty, laborMin: p.laborMin, packagingCost: p.packagingCost, price: p.price.medium }, r, r ? rc.get(r.id)! : null, s) };
    }),
  };
}

/** One day's orders, what to bake (by product and choices), and what to measure out. */
export async function bakeDay(deps: Deps, b: Business, date: string) {
  const rows = await deps.db.select().from(appointments).where(and(live(b.id), eq(appointments.checkIn, date))).orderBy(asc(appointments.startsAt), asc(appointments.createdAt));
  if (!rows.length) return { orders: [], bake: [], needs: [] };
  const [items, people, wins, prods, kit] = await Promise.all([
    deps.db.select().from(appointmentItems).where(inArray(appointmentItems.appointmentId, rows.map((r) => r.id))),
    deps.db.select().from(clients).where(inArray(clients.id, [...new Set(rows.map((r) => r.clientId))])),
    deps.db.select().from(pickupWindows).where(eq(pickupWindows.businessId, b.id)),
    deps.db.select().from(services).where(eq(services.businessId, b.id)),
    costingData(deps, b.id),
  ]);
  const orders = rows.map((a) => {
    const c = people.find((p) => p.id === a.clientId);
    const w = wins.find((x) => x.id === a.windowId);
    const mine = items.filter((i) => i.appointmentId === a.id);
    return {
      id: a.id, ref: a.ref, status: a.status, fulfillment: a.fulfillment ?? "pickup", window: w ? windowLabel(w) : null, windowId: a.windowId,
      client: c ? { id: c.id, firstName: c.firstName, lastName: c.lastName, phone: c.phone } : null, address: a.address,
      items: mine.filter((i) => i.serviceId).map((i) => ({ name: i.name, quantity: i.quantity, options: i.options?.labels ?? [] })),
      details: a.details, notes: a.customerNotes || a.staffNotes, total: a.subtotal, paid: a.amountPaid, balance: Math.max(0, a.subtotal - a.amountPaid),
      pickupPlanId: a.pickupPlanId, dropId: a.dropId,
    };
  });
  const bake = new Map<string, { name: string; options: string[]; quantity: number }>();
  for (const i of items.filter((x) => x.serviceId)) {
    const key = `${i.serviceId}|${(i.options?.labels ?? []).join("|")}`;
    const cur = bake.get(key) ?? { name: i.name, options: i.options?.labels ?? [], quantity: 0 };
    cur.quantity += i.quantity;
    bake.set(key, cur);
  }
  const needs = bakeNeeds(items.filter((x) => x.serviceId).map((i) => { const p = prods.find((x) => x.id === i.serviceId); return { recipeId: p?.recipeId ?? null, recipeQty: p?.recipeQty ?? 1, quantity: i.quantity }; }), kit.ings, kit.recs);
  return { orders, bake: [...bake.values()].sort((a, c) => a.name.localeCompare(c.name)), needs };
}

/** What to buy for orders in a date range, after what's on hand. */
export async function shoppingList(deps: Deps, b: Business, from: string, to: string) {
  const rows = await deps.db.select({ i: appointmentItems }).from(appointmentItems).innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId)).where(and(live(b.id), gte(appointments.checkIn, from), lte(appointments.checkIn, to)));
  const [prods, kit] = await Promise.all([deps.db.select().from(services).where(eq(services.businessId, b.id)), costingData(deps, b.id)]);
  const needs = bakeNeeds(rows.filter((r) => r.i.serviceId).map(({ i }) => { const p = prods.find((x) => x.id === i.serviceId); return { recipeId: p?.recipeId ?? null, recipeQty: p?.recipeQty ?? 1, quantity: i.quantity }; }), kit.ings, kit.recs);
  return needs.map((n) => {
    const ing = kit.ingRows.find((x) => x.id === n.ingredientId)!;
    const onHand = ing.stockQty ?? null;
    const toBuy = onHand == null ? n.qty : Math.max(0, Math.round((n.qty - onHand) * 100) / 100);
    return { ...n, onHand, toBuy, packs: ing.purchaseQty > 0 ? Math.ceil(toBuy / ing.purchaseQty) : null, packSize: `${ing.purchaseQty} ${ing.purchaseUnit}`, low: onHand != null && ing.lowStockQty != null && onHand <= ing.lowStockQty };
  });
}

/** Label for one product: ingredients by weight, allergens, net weight, the state statement and the date made. */
export async function labelFor(deps: Deps, b: Business, serviceId: string, madeOn?: string) {
  const p = await deps.db.query.services.findFirst({ where: and(eq(services.id, serviceId), eq(services.businessId, b.id)) });
  if (!p) throw notFound("Item");
  const s = bakerySettingsOf(b);
  const preset = presetFor(s.state);
  const kit = await costingData(deps, b.id);
  const rc = p.recipeId ? costRecipe(p.recipeId, kit.ings, kit.recs) : null;
  const ing = rc ? labelIngredients(rc, kit.ings) : null;
  return {
    name: p.name, business: b.name, address: b.address && (!b.city || b.address.includes(b.city)) ? b.address : [b.address, b.city, b.region, b.postalCode].filter(Boolean).join(", "),
    ingredients: ing?.ingredients ?? "", contains: ing?.contains ?? "", netWeight: p.netWeight ?? "",
    statement: s.labelStatement || preset?.statement || "", madeOn: s.labelDate || preset?.dateRequired ? (madeOn ?? todayOf(deps, b)) : null,
    missing: [!p.recipeId && "Link a recipe so ingredients and allergens fill in", !p.netWeight && "Add the net weight", s.cottage && !(s.labelStatement || preset?.statement) && "Add the statement your state requires"].filter(Boolean) as string[],
  };
}

/* ---------------------------- sales cap (cottage food) ---------------------------- */

export async function salesThisYear(deps: Deps, b: Business) {
  const year = todayOf(deps, b).slice(0, 4);
  const [row] = await deps.db.select({ n: sql<number>`coalesce(sum(${appointments.subtotal}), 0)::int` }).from(appointments).where(and(eq(appointments.businessId, b.id), notInArray(appointments.status, INACTIVE), gte(appointments.checkIn, `${year}-01-01`), lte(appointments.checkIn, `${year}-12-31`)));
  const s = bakerySettingsOf(b);
  const cap = s.salesCap || presetFor(s.state)?.salesCap || 0;
  return { year, sales: row?.n ?? 0, cap, pct: cap ? Math.round(((row?.n ?? 0) / cap) * 100) : null };
}

/* ----------------------------------- money ----------------------------------- */

/** Revenue, the ingredient cost of what was sold (from recipes at today's prices), other expenses and profit. */
export async function moneyReport(deps: Deps, b: Business, from: string, to: string) {
  const rows = await deps.db.select({ a: appointments, i: appointmentItems }).from(appointmentItems).innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId)).where(and(live(b.id), gte(appointments.checkIn, from), lte(appointments.checkIn, to)));
  const c = await costing(deps, b);
  const unitCost = new Map(c.products.map((p) => [p.id, p.cost.ingredients + p.cost.packaging]));
  const revenue = [...new Map(rows.map((r) => [r.a.id, r.a.subtotal])).values()].reduce((x, y) => x + y, 0);
  const cogs = rows.filter((r) => r.i.serviceId).reduce((x, r) => x + (unitCost.get(r.i.serviceId!) ?? 0) * r.i.quantity, 0);
  const passThrough = rows.filter((r) => !r.i.serviceId && /^(Tax|Tip)/.test(r.i.name)).reduce((x, r) => x + r.i.amount, 0);
  const ex = await deps.db.select().from(expenses).where(and(eq(expenses.businessId, b.id), gte(expenses.date, from), lte(expenses.date, to))).orderBy(asc(expenses.date));
  const other = ex.filter((e) => e.category !== "Ingredients").reduce((x, e) => x + e.amount, 0);
  const bought = ex.filter((e) => e.category === "Ingredients").reduce((x, e) => x + e.amount, 0);
  const orders = new Set(rows.map((r) => r.a.id)).size;
  return { from, to, orders, revenue, passThrough, cogs, otherExpenses: other, ingredientPurchases: bought, profit: revenue - passThrough - cogs - other, cashProfit: revenue - passThrough - bought - other, expenses: ex };
}

/** Logging an ingredient purchase updates its price (to what you just paid) and what's on hand. */
export async function addExpense(deps: Deps, b: Business, e: { date: string; amount: number; category: string; note?: string; ingredientId?: string | null; qty?: number | null }) {
  if (e.ingredientId) {
    const ing = await deps.db.query.ingredients.findFirst({ where: and(eq(ingredients.id, e.ingredientId), eq(ingredients.businessId, b.id)) });
    if (!ing) throw notFound("Ingredient");
    if (e.qty && e.qty > 0) {
      await deps.db.update(ingredients).set({ purchasePrice: Math.round((e.amount / e.qty) * ing.purchaseQty), ...(ing.stockQty != null ? { stockQty: ing.stockQty + e.qty } : {}) }).where(eq(ingredients.id, ing.id));
    }
  }
  const [row] = await deps.db.insert(expenses).values({ ...e, businessId: b.id, note: e.note ?? "" }).returning();
  return row!;
}

/* ------------------------------ drops and alerts ------------------------------ */

export async function dropView(deps: Deps, b: Business, d: typeof drops.$inferSelect) {
  const [rows, sold, wins] = await Promise.all([
    deps.db.select({ di: dropItems, s: services }).from(dropItems).innerJoin(services, eq(services.id, dropItems.serviceId)).where(eq(dropItems.dropId, d.id)).orderBy(asc(dropItems.sort)),
    deps.db.select({ serviceId: appointmentItems.serviceId, n: sql<number>`coalesce(sum(${appointmentItems.quantity}), 0)::int` }).from(appointmentItems).innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId)).where(and(live(b.id), eq(appointments.dropId, d.id))).groupBy(appointmentItems.serviceId),
    d.windowIds.length ? deps.db.select().from(pickupWindows).where(inArray(pickupWindows.id, d.windowIds)) : Promise.resolve([] as Window[]),
  ]);
  const now = nowOf(deps);
  return {
    ...d, state: now < d.opensAt ? "upcoming" : now < d.closesAt ? "open" : "closed",
    windows: wins.map((w) => ({ id: w.id, label: windowLabel(w) })),
    items: rows.map(({ di, s }) => { const n = sold.find((x) => x.serviceId === s.id)?.n ?? 0; return { serviceId: s.id, name: s.name, description: s.description, price: s.price.medium, photoUrl: s.photoUrl, options: s.options, rules: s.rules, quantity: di.quantity, sold: n, left: di.quantity > 0 ? Math.max(0, di.quantity - n) : null }; }),
  };
}

/** "Text me when orders open": a customer with the drop_alerts tag. STOP replies unsubscribe them like any client. */
export async function subscribeAlerts(deps: Deps, b: Business, p: { name: string; phone: string }) {
  const digits = p.phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (digits.length !== 10) throw new HttpError(400, "Enter a 10-digit mobile number.", "bad_phone");
  let c = await deps.db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), sql`regexp_replace(coalesce(${clients.phone}, ''), '[^0-9]', '', 'g') in (${digits}, ${`1${digits}`})`) });
  const [first, ...rest] = p.name.trim().split(/\s+/);
  if (!c) [c] = await deps.db.insert(clients).values({ businessId: b.id, firstName: first || "Friend", lastName: rest.join(" "), phone: `+1${digits}`, source: "booking_link", tags: ["drop_alerts"], marketingOptIn: true }).returning();
  else if (!c.tags.includes("drop_alerts") || c.smsOptOut) [c] = await deps.db.update(clients).set({ tags: [...new Set([...c.tags, "drop_alerts"])], marketingOptIn: true, smsOptOut: false }).where(eq(clients.id, c.id)).returning();
  await once(deps, b.id, `alerts_welcome:${c!.id}`, () => sendToClient(deps, b, c!, `${b.name}: you're on the list! We'll text you when orders open. Reply STOP to opt out.`, { source: "drop_alerts" }));
  return c!;
}

/** Automations: announce drops as they open, offer freed-up items to the waitlist. */
export async function runDrops(deps: Deps, b: Business) {
  const now = nowOf(deps);
  let n = 0;
  const opening = await deps.db.select().from(drops).where(and(eq(drops.businessId, b.id), eq(drops.published, true), isNull(drops.announcedAt), lte(drops.opensAt, now), gte(drops.closesAt, now)));
  if (opening.length) {
    const fans = await deps.db.select().from(clients).where(and(eq(clients.businessId, b.id), sql`'drop_alerts' = any(${clients.tags})`, eq(clients.smsOptOut, false)));
    for (const d of opening) {
      await deps.db.update(drops).set({ announcedAt: now }).where(eq(drops.id, d.id));
      const link = `${deps.config.webUrl}/b/${b.slug}?drop=${d.id}`;
      for (const c of fans) if (await once(deps, b.id, `drop_open:${d.id}:${c.id}`, () => sendToClient(deps, b, c, `${b.name}: orders for ${d.name} are open now! ${link} Reply STOP to opt out.`, { source: "drop_alerts" }))) n++;
    }
  }
  const open = await deps.db.select().from(drops).where(and(eq(drops.businessId, b.id), lte(drops.opensAt, now), gte(drops.closesAt, now)));
  for (const d of open) {
    const v = await dropView(deps, b, d);
    const waiting = await deps.db.select({ w: dropWaitlist, c: clients }).from(dropWaitlist).innerJoin(clients, eq(clients.id, dropWaitlist.clientId)).where(and(eq(dropWaitlist.dropId, d.id), isNull(dropWaitlist.notifiedAt))).orderBy(asc(dropWaitlist.createdAt));
    for (const item of v.items) {
      if (item.left == null || item.left <= 0) continue;
      for (const { w, c } of waiting.filter((x) => x.w.serviceId === item.serviceId).slice(0, item.left)) {
        await deps.db.update(dropWaitlist).set({ notifiedAt: now }).where(eq(dropWaitlist.id, w.id));
        await sendToClient(deps, b, c, `${b.name}: a ${item.name.toLowerCase()} just opened up in ${d.name}. First come, first served: ${deps.config.webUrl}/b/${b.slug}?drop=${d.id}`, { source: "drop_waitlist" });
        n++;
      }
    }
  }
  return n;
}

/* ------------------------------ weekly pickup plans ------------------------------ */

/** Creates the next week of orders for each active plan (once per plan per day). Charging happens with balances. */
export async function runPickupPlans(deps: Deps, b: Business, today: string) {
  const plans = await deps.db.select().from(pickupPlans).where(and(eq(pickupPlans.businessId, b.id), eq(pickupPlans.status, "active")));
  let n = 0;
  for (const p of plans) {
    const w = await deps.db.query.pickupWindows.findFirst({ where: eq(pickupWindows.id, p.windowId) });
    if (!w || !w.active) continue;
    for (let i = 0; i < 8; i++) {
      const date = addDaysIso(today, i);
      if (date < p.startDate || !w.weekdays.includes(weekdayOf(date))) continue;
      const weeks = Math.floor((Date.parse(date) - Date.parse(p.startDate)) / (7 * 86_400_000));
      if (p.frequency === "biweekly" && weeks % 2 !== 0) continue;
      const exists = await deps.db.query.appointments.findFirst({ where: and(eq(appointments.pickupPlanId, p.id), eq(appointments.checkIn, date)) });
      if (exists) continue;
      try {
        await placeOrder(deps, b, { clientId: p.clientId, date, windowId: w.id, items: [{ serviceId: p.serviceId, quantity: p.quantity, chosen: p.chosen }], source: "staff", force: true, pickupPlanId: p.id, notes: "Weekly pickup plan" });
        n++;
      } catch (e) {
        await notifyStaff(deps, b.id, "Couldn't add a weekly order", e instanceof Error ? e.message : String(e), { data: { kind: "pickup_plan", planId: p.id } }).catch(() => 0);
      }
    }
  }
  return n;
}

/** Sales cap alerts at 80% and 100%, once each per year. */
export async function runSalesCap(deps: Deps, b: Business) {
  const s = await salesThisYear(deps, b);
  if (!s.cap || s.pct == null) return 0;
  for (const at of [100, 80]) {
    if (s.pct >= at) {
      await once(deps, b.id, `sales_cap:${s.year}:${at}`, () => notifyStaff(deps, b.id, at === 100 ? "Cottage food sales cap reached" : "Nearing your cottage food sales cap", `${money(s.sales)} of ${money(s.cap)} this year (${s.pct}%). Check your state's rules before taking more orders.`, { data: { kind: "sales_cap" } }).catch(() => 0));
      return 1;
    }
  }
  return 0;
}
