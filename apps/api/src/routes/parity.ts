import { requireFeature } from "../services/usage.ts";

import { addDaysIso, isIsoDate, zonedParts, zonedToUtc } from "@furwell/core";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Business, Deps, Env } from "../context.ts";
import {
  appointmentItems, appointments, businesses, careItems, careLogs, clients, giftCards, invoices, payments, pets, promoCodes, pushTokens, reportCards, shifts, staff, staffTimeOff, timeEntries, timeOffRequests, users, waitlistEntries,
} from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { newToken } from "../lib/crypto.ts";
import { body, HttpError, notFound, query, patchOf } from "../lib/http.ts";
import { dispatchYard } from "../services/dispatch.ts";
import { checkGoogleAuth } from "./parity-auth.ts";
import { checkAvailability, createGoogleBooking, googleBookingStatus, googleFeeds, updateGoogleBooking } from "../services/google.ts";
import { sendToClient } from "../services/messaging.ts";
import { checkPromo, findGiftCard, newGiftCode, normCode } from "../services/promos.ts";
import { notifyStaff } from "../services/push.ts";
import { qboAuthUrl, qboCallback, qboConfigured, syncQbo } from "../services/qbo.ts";
import { acceptOffer } from "../services/waitlist.ts";

const uuid = z.string().uuid();
const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const cents = z.number().int().min(0).max(10_000_000);
const csv = (rows: (string | number | null | undefined)[][]) => rows.map((r) => r.map((v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\n") + "\n";
const $ = (c: number) => (c / 100).toFixed(2);

/* ------------------------------------ timesheets ------------------------------------ */

/** Worked minutes per staff member, with weekly overtime past 40h (US FLSA default). Open entries count up to now. */
export async function timesheet(deps: Deps, b: Business, from: string, to: string) {
  const now = deps.now?.() ?? new Date();
  const rows = await deps.db.select().from(timeEntries).where(and(eq(timeEntries.businessId, b.id), gte(timeEntries.clockIn, zonedToUtc(from, 0, b.timezone)), lt(timeEntries.clockIn, zonedToUtc(addDaysIso(to, 1), 0, b.timezone)))).orderBy(asc(timeEntries.clockIn));
  const team = await deps.db.select().from(staff).where(eq(staff.businessId, b.id));
  return team.map((s) => {
    const mine = rows.filter((r) => r.staffId === s.id);
    const weeks = new Map<string, number>();
    for (const e of mine) {
      const mins = Math.max(0, Math.round(((e.clockOut ?? now).getTime() - e.clockIn.getTime()) / 60000) - e.breakMin);
      const d = zonedParts(e.clockIn, b.timezone).date;
      const wk = addDaysIso(d, -new Date(`${d}T12:00:00Z`).getUTCDay());
      weeks.set(wk, (weeks.get(wk) ?? 0) + mins);
    }
    const total = [...weeks.values()].reduce((a, x) => a + x, 0);
    const overtime = [...weeks.values()].reduce((a, x) => a + Math.max(0, x - 40 * 60), 0);
    const regular = total - overtime;
    const pay = Math.round((regular / 60) * s.hourlyRate + (overtime / 60) * s.hourlyRate * 1.5);
    return { staffId: s.id, name: s.name, hourlyRate: s.hourlyRate, regularMin: regular, overtimeMin: overtime, hourlyPay: pay, entries: mine.length, open: mine.some((e) => !e.clockOut) };
  });
}

export function parityAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  const today = (b: Business) => zonedParts(deps.now?.() ?? new Date(), b.timezone).date;

  /* ------------------------------------ promo codes ------------------------------------ */
  const promoBody = z.object({ code: z.string().min(2).max(30), kind: z.enum(["percent", "amount"]), value: z.number().int().min(1).max(1_000_000), serviceIds: z.array(uuid).max(50).default([]), firstVisitOnly: z.boolean().default(false), startsOn: isoDate.nullable().optional(), endsOn: isoDate.nullable().optional(), maxUses: z.number().int().min(1).nullable().optional(), active: z.boolean().optional() });
  r.get("/:businessId/promo-codes", can("clients.manage"), async (c) => c.json({ promoCodes: await db.select().from(promoCodes).where(eq(promoCodes.businessId, c.get("business").id)).orderBy(desc(promoCodes.createdAt)) }));
  r.post("/:businessId/promo-codes", can("business.manage"), async (c) => {
    const p = await body(c, promoBody);
    if (p.kind === "percent" && p.value > 100) throw new HttpError(400, "A percent can't be over 100.", "validation");
    try {
      const [row] = await db.insert(promoCodes).values({ ...p, code: normCode(p.code), businessId: c.get("business").id }).returning();
      return c.json({ promoCode: row }, 201);
    } catch { throw new HttpError(409, "You already have a code like that.", "duplicate"); }
  });
  r.patch("/:businessId/promo-codes/:id", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ active: z.boolean(), endsOn: isoDate.nullable(), maxUses: z.number().int().min(1).nullable() }).partial());
    const [row] = await db.update(promoCodes).set(p).where(and(eq(promoCodes.id, c.req.param("id")), eq(promoCodes.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Promo code");
    return c.json({ promoCode: row });
  });

  /* ------------------------------------ gift cards ------------------------------------ */
  r.get("/:businessId/gift-cards", can("clients.manage"), async (c) => c.json({ giftCards: await db.select().from(giftCards).where(and(eq(giftCards.businessId, c.get("business").id), sql`${giftCards.status} <> 'pending'`)).orderBy(desc(giftCards.createdAt)).limit(500) }));
  r.get("/:businessId/gift-cards/lookup", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ code: z.string().min(4).max(40) }));
    const g = await findGiftCard(deps, c.get("business").id, q.code);
    if (!g || g.status === "pending") throw notFound("Gift card");
    return c.json({ giftCard: { code: g.code, balance: g.balance, status: g.status, recipientName: g.recipientName } });
  });
  /** Sold at the desk: paid in cash/check/card on file outside the card flow, active right away. */
  r.post("/:businessId/gift-cards", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ amount: cents.min(500), method: z.enum(["cash", "check", "other"]).default("cash"), recipientName: z.string().max(80).optional(), recipientEmail: z.string().email().optional(), purchaserEmail: z.string().email().optional(), message: z.string().max(500).optional() }));
    const b = c.get("business");
    const [g] = await db.insert(giftCards).values({ businessId: b.id, code: newGiftCode(), initial: p.amount, balance: p.amount, status: "active", recipientName: p.recipientName, recipientEmail: p.recipientEmail?.toLowerCase(), purchaserEmail: p.purchaserEmail?.toLowerCase(), message: p.message ?? "" }).returning();
    await db.insert(payments).values({ businessId: b.id, kind: "gift_card_sale", amount: p.amount, status: "succeeded", method: p.method, stripeId: `giftsale:${g!.id}` });
    if (p.recipientEmail) await deps.notify.email(p.recipientEmail, `A ${b.name} gift card for you`, giftEmail(deps, b, g!));
    return c.json({ giftCard: g, url: `${deps.config.webUrl}/gift/${g!.id}` }, 201);
  });
  r.post("/:businessId/gift-cards/:id/void", can("business.manage"), async (c) => {
    const [g] = await db.update(giftCards).set({ status: "void" }).where(and(eq(giftCards.id, c.req.param("id")), eq(giftCards.businessId, c.get("business").id))).returning();
    if (!g) throw notFound("Gift card");
    return c.json({ giftCard: g });
  });

  /* -------------------------------------- waitlist -------------------------------------- */
  r.get("/:businessId/waitlist", can("calendar.view"), async (c) => {
    const rows = await db.select({ w: waitlistEntries, first: clients.firstName, last: clients.lastName, phone: clients.phone }).from(waitlistEntries).innerJoin(clients, eq(clients.id, waitlistEntries.clientId))
      .where(and(eq(waitlistEntries.businessId, c.get("business").id), inArray(waitlistEntries.status, ["waiting", "offered"]))).orderBy(asc(waitlistEntries.createdAt));
    return c.json({ waitlist: rows.map((x) => ({ ...x.w, client: `${x.first} ${x.last}`.trim(), phone: x.phone })) });
  });
  r.delete("/:businessId/waitlist/:id", can("calendar.manage"), async (c) => {
    await db.update(waitlistEntries).set({ status: "cancelled" }).where(and(eq(waitlistEntries.id, c.req.param("id")), eq(waitlistEntries.businessId, c.get("business").id)));
    return c.body(null, 204);
  });

  /* ------------------------------------ boarding care ------------------------------------ */
  const careBody = z.object({ kind: z.enum(["feeding", "medication"]), name: z.string().min(1).max(80), amount: z.string().max(60).default(""), instructions: z.string().max(500).default(""), times: z.array(z.number().int().min(0).max(1439)).min(1).max(8), active: z.boolean().optional() });
  r.get("/:businessId/pets/:petId/care", can("calendar.view"), async (c) => c.json({ items: await db.select().from(careItems).where(and(eq(careItems.petId, c.req.param("petId")), eq(careItems.businessId, c.get("business").id))).orderBy(asc(careItems.createdAt)) }));
  r.post("/:businessId/pets/:petId/care", can("clients.manage"), async (c) => {
    const p = await body(c, careBody);
    const bid = c.get("business").id;
    const pet = await db.query.pets.findFirst({ where: and(eq(pets.id, c.req.param("petId")), eq(pets.businessId, bid)) });
    if (!pet) throw notFound("Pet");
    const [row] = await db.insert(careItems).values({ ...p, businessId: bid, petId: pet.id }).returning();
    return c.json({ item: row }, 201);
  });
  r.patch("/:businessId/care/:id", can("clients.manage"), async (c) => {
    const p = await body(c, patchOf(careBody));
    const [row] = await db.update(careItems).set(p).where(and(eq(careItems.id, c.req.param("id")), eq(careItems.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Care item");
    return c.json({ item: row });
  });
  /** Today's care board: every pet staying over, each feeding/med time, and whether it was done. */
  r.get("/:businessId/care/board", can("calendar.view"), async (c) => {
    const b = c.get("business");
    const q = query(c, z.object({ date: isoDate.optional() }));
    const day = q.date ?? today(b);
    const stays = await db.select({ a: appointments, petId: appointmentItems.petId, pet: pets.name, photo: pets.photoUrl, first: clients.firstName, last: clients.lastName })
      .from(appointments).innerJoin(appointmentItems, eq(appointmentItems.appointmentId, appointments.id)).innerJoin(pets, eq(pets.id, appointmentItems.petId)).innerJoin(clients, eq(clients.id, appointments.clientId))
      .where(and(eq(appointments.businessId, b.id), inArray(appointments.status, ["confirmed", "checked_in", "in_progress", "ready"]), or(and(eq(appointments.careType, "boarding"), lte(appointments.checkIn, day), gte(appointments.checkOut, day)), and(eq(appointments.careType, "daycare"), eq(appointments.checkIn, day)))));
    const uniq = [...new Map(stays.map((s) => [`${s.a.id}:${s.petId}`, s])).values()];
    const petIds = [...new Set(uniq.map((s) => s.petId!))];
    const items = petIds.length ? await db.select().from(careItems).where(and(inArray(careItems.petId, petIds), eq(careItems.active, true))) : [];
    const logs = uniq.length ? await db.select().from(careLogs).where(and(inArray(careLogs.appointmentId, [...new Set(uniq.map((s) => s.a.id))]), eq(careLogs.day, day))) : [];
    const nowMin = day === today(b) ? zonedParts(deps.now?.() ?? new Date(), b.timezone).minutes : day < today(b) ? 1440 : -1;
    return c.json({
      date: day,
      pets: uniq.map((s) => ({
        appointmentId: s.a.id, careType: s.a.careType, petId: s.petId, pet: s.pet, photo: s.photo, owner: `${s.first} ${s.last}`.trim(), unitId: s.a.unitId, checkOut: s.a.checkOut,
        tasks: items.filter((i) => i.petId === s.petId).flatMap((i) => i.times.map((t) => {
          const log = logs.find((l) => l.careItemId === i.id && l.appointmentId === s.a.id && l.slot === t);
          return { careItemId: i.id, kind: i.kind, name: i.name, amount: i.amount, instructions: i.instructions, slot: t, log, overdue: !log && nowMin > t + 60 };
        })).sort((x, y) => x.slot - y.slot),
      })),
    });
  });
  r.post("/:businessId/care/log", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ careItemId: uuid, appointmentId: uuid, day: isoDate, slot: z.number().int().min(0).max(1439), outcome: z.enum(["given", "refused", "skipped"]), note: z.string().max(500).default("") }));
    const b = c.get("business");
    const item = await db.query.careItems.findFirst({ where: and(eq(careItems.id, p.careItemId), eq(careItems.businessId, b.id)) });
    if (!item) throw notFound("Care item");
    const u = c.get("user");
    const [row] = await db.insert(careLogs).values({ ...p, byUserId: u.id, byName: u.name || u.email }).onConflictDoUpdate({ target: [careLogs.careItemId, careLogs.appointmentId, careLogs.day, careLogs.slot], set: { outcome: p.outcome, note: p.note, byUserId: u.id, byName: u.name || u.email, at: new Date() } }).returning();
    if (item.kind === "medication" && p.outcome === "refused") await notifyStaff(deps, b.id, "Medication refused", `${item.name} at ${Math.floor(p.slot / 60)}:${String(p.slot % 60).padStart(2, "0")} was refused.`).catch(() => 0);
    return c.json({ log: row }, 201);
  });
  /** Daily photo update for a boarding guest: a report card the owner gets by text/push. */
  r.post("/:businessId/appointments/:id/daily-update", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ petId: uuid.nullable().optional(), photos: z.array(z.string().url().max(500)).min(1).max(8), note: z.string().max(1000).default(""), mood: z.enum(["great", "good", "nervous", "difficult"]).default("great") }));
    const b = c.get("business");
    const a = await db.query.appointments.findFirst({ where: and(eq(appointments.id, c.req.param("id")), eq(appointments.businessId, b.id)) });
    if (!a || (a.careType !== "boarding" && a.careType !== "daycare")) throw notFound("Stay");
    const [card] = await db.insert(reportCards).values({ businessId: b.id, appointmentId: a.id, petId: p.petId ?? null, token: newToken(), mood: p.mood, notes: p.note, photos: p.photos, sentAt: new Date() }).returning();
    const cl = await db.query.clients.findFirst({ where: eq(clients.id, a.clientId) });
    const pet = p.petId ? await db.query.pets.findFirst({ where: eq(pets.id, p.petId) }) : null;
    const res = cl ? await sendToClient(deps, b, cl, `${pet?.name ?? "Your pup"}'s day at ${b.name}: ${deps.config.webUrl}/r/${card!.token}`, { source: "daily_update", subject: "Today's update" }) : null;
    return c.json({ url: `${deps.config.webUrl}/r/${card!.token}`, delivered: res?.delivered ?? null }, 201);
  });

  /* ---------------------------------- shifts & time off ---------------------------------- */
  r.get("/:businessId/shifts", can("calendar.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate }));
    const b = c.get("business");
    const m = c.get("membership");
    const rows = await db.select().from(shifts).where(and(eq(shifts.businessId, b.id), gte(shifts.startsAt, zonedToUtc(q.from, 0, b.timezone)), lt(shifts.startsAt, zonedToUtc(addDaysIso(q.to, 1), 0, b.timezone)), m.role === "staff" ? and(eq(shifts.staffId, m.staffId ?? sql`null`), eq(shifts.published, true)) : undefined)).orderBy(asc(shifts.startsAt));
    const off = await db.select().from(timeOffRequests).where(and(eq(timeOffRequests.businessId, b.id), m.role === "staff" ? eq(timeOffRequests.staffId, m.staffId ?? sql`null`) : undefined)).orderBy(desc(timeOffRequests.createdAt)).limit(100);
    return c.json({ shifts: rows, timeOff: off });
  });
  r.post("/:businessId/shifts", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ staffId: uuid, startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }), role: z.string().max(40).default(""), note: z.string().max(300).default("") }));
    if (p.endsAt <= p.startsAt) throw new HttpError(400, "A shift has to end after it starts.", "validation");
    const s = await db.query.staff.findFirst({ where: and(eq(staff.id, p.staffId), eq(staff.businessId, c.get("business").id)) });
    if (!s) throw notFound("Team member");
    const [row] = await db.insert(shifts).values({ ...p, startsAt: new Date(p.startsAt), endsAt: new Date(p.endsAt), businessId: c.get("business").id }).returning();
    return c.json({ shift: row }, 201);
  });
  r.delete("/:businessId/shifts/:id", can("business.manage"), async (c) => {
    await db.delete(shifts).where(and(eq(shifts.id, c.req.param("id")), eq(shifts.businessId, c.get("business").id)));
    return c.body(null, 204);
  });
  /** Publishing a week tells everyone their shifts (push). */
  r.post("/:businessId/shifts/publish", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ from: isoDate, to: isoDate }));
    const b = c.get("business");
    const rows = await db.update(shifts).set({ published: true }).where(and(eq(shifts.businessId, b.id), eq(shifts.published, false), gte(shifts.startsAt, zonedToUtc(p.from, 0, b.timezone)), lt(shifts.startsAt, zonedToUtc(addDaysIso(p.to, 1), 0, b.timezone)))).returning();
    for (const sid of new Set(rows.map((x) => x.staffId))) await notifyStaff(deps, b.id, "Your schedule is out", `${rows.filter((x) => x.staffId === sid).length} shift(s) between ${p.from} and ${p.to}.`, { staffId: sid }).catch(() => 0);
    return c.json({ published: rows.length });
  });
  r.post("/:businessId/time-off-requests", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ staffId: uuid.optional(), startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }), reason: z.string().max(300).default("") }));
    const m = c.get("membership");
    const staffId = m.role === "staff" ? m.staffId : p.staffId ?? m.staffId;
    if (!staffId) throw new HttpError(400, "Pick a team member.", "validation");
    const [row] = await db.insert(timeOffRequests).values({ businessId: c.get("business").id, staffId, startsAt: new Date(p.startsAt), endsAt: new Date(p.endsAt), reason: p.reason }).returning();
    await notifyStaff(deps, c.get("business").id, "Time-off request", `${p.startsAt.slice(0, 10)} → ${p.endsAt.slice(0, 10)}${p.reason ? `: ${p.reason}` : ""}`).catch(() => 0);
    return c.json({ request: row }, 201);
  });
  /** Approving blocks the time on the calendar so nobody can book it. */
  r.post("/:businessId/time-off-requests/:id/decide", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ approve: z.boolean() }));
    const b = c.get("business");
    const [row] = await db.update(timeOffRequests).set({ status: p.approve ? "approved" : "denied", decidedByUserId: c.get("user").id }).where(and(eq(timeOffRequests.id, c.req.param("id")), eq(timeOffRequests.businessId, b.id), eq(timeOffRequests.status, "pending"))).returning();
    if (!row) throw notFound("Request");
    if (p.approve) await db.insert(staffTimeOff).values({ staffId: row.staffId, startsAt: row.startsAt, endsAt: row.endsAt, reason: row.reason || "Time off" });
    await notifyStaff(deps, b.id, `Time off ${p.approve ? "approved" : "declined"}`, `${row.startsAt.toISOString().slice(0, 10)} → ${row.endsAt.toISOString().slice(0, 10)}`, { staffId: row.staffId }).catch(() => 0);
    return c.json({ request: row });
  });

  /* -------------------------------------- time clock -------------------------------------- */
  const mine = async (c: { get: (k: "membership") => Env["Variables"]["membership"] }, staffId?: string) => {
    const m = c.get("membership");
    const id = m.role === "staff" || !staffId ? m.staffId : staffId;
    if (!id) throw new HttpError(400, "Your login isn't linked to a team member.", "no_staff");
    return id;
  };
  r.get("/:businessId/clock", can("appointments.own"), async (c) => {
    const staffId = await mine(c, c.req.query("staffId"));
    const open = await db.query.timeEntries.findFirst({ where: and(eq(timeEntries.staffId, staffId), isNull(timeEntries.clockOut)) });
    return c.json({ open: open ?? null });
  });
  r.post("/:businessId/clock/in", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ staffId: uuid.optional(), lat: z.number().optional(), lng: z.number().optional(), note: z.string().max(300).default("") }));
    const staffId = await mine(c, p.staffId);
    if (await db.query.timeEntries.findFirst({ where: and(eq(timeEntries.staffId, staffId), isNull(timeEntries.clockOut)) })) throw new HttpError(409, "Already clocked in.", "clocked_in");
    const [row] = await db.insert(timeEntries).values({ businessId: c.get("business").id, staffId, clockIn: deps.now?.() ?? new Date(), lat: p.lat, lng: p.lng, note: p.note }).returning();
    return c.json({ entry: row }, 201);
  });
  const openEntry = async (staffId: string) => {
    const e = await db.query.timeEntries.findFirst({ where: and(eq(timeEntries.staffId, staffId), isNull(timeEntries.clockOut)) });
    if (!e) throw new HttpError(409, "You're not clocked in.", "not_clocked_in");
    return e;
  };
  r.post("/:businessId/clock/break", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ staffId: uuid.optional() }));
    const e = await openEntry(await mine(c, p.staffId));
    const now = deps.now?.() ?? new Date();
    const [row] = await db.update(timeEntries).set(e.breakStartedAt ? { breakStartedAt: null, breakMin: e.breakMin + Math.round((now.getTime() - e.breakStartedAt.getTime()) / 60000) } : { breakStartedAt: now }).where(eq(timeEntries.id, e.id)).returning();
    return c.json({ entry: row, onBreak: !!row!.breakStartedAt });
  });
  r.post("/:businessId/clock/out", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ staffId: uuid.optional() }));
    const e = await openEntry(await mine(c, p.staffId));
    const now = deps.now?.() ?? new Date();
    const extra = e.breakStartedAt ? Math.round((now.getTime() - e.breakStartedAt.getTime()) / 60000) : 0;
    const [row] = await db.update(timeEntries).set({ clockOut: now, breakStartedAt: null, breakMin: e.breakMin + extra }).where(eq(timeEntries.id, e.id)).returning();
    return c.json({ entry: row });
  });
  r.get("/:businessId/time-entries", can("reports.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate, staffId: uuid.optional() }));
    const b = c.get("business");
    const rows = await db.select().from(timeEntries).where(and(eq(timeEntries.businessId, b.id), q.staffId ? eq(timeEntries.staffId, q.staffId) : undefined, gte(timeEntries.clockIn, zonedToUtc(q.from, 0, b.timezone)), lt(timeEntries.clockIn, zonedToUtc(addDaysIso(q.to, 1), 0, b.timezone)))).orderBy(desc(timeEntries.clockIn));
    return c.json({ entries: rows, timesheet: await timesheet(deps, b, q.from, q.to) });
  });
  /** Managers fix forgotten clock-outs and wrong times. */
  r.patch("/:businessId/time-entries/:id", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ clockIn: z.string().datetime({ offset: true }), clockOut: z.string().datetime({ offset: true }).nullable(), breakMin: z.number().int().min(0).max(600), note: z.string().max(300) }).partial());
    const [row] = await db.update(timeEntries).set({ ...p, clockIn: p.clockIn ? new Date(p.clockIn) : undefined, clockOut: p.clockOut === undefined ? undefined : p.clockOut ? new Date(p.clockOut) : null, editedByUserId: c.get("user").id }).where(and(eq(timeEntries.id, c.req.param("id")), eq(timeEntries.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Time entry");
    return c.json({ entry: row });
  });

  /* ------------------------------------- exports ------------------------------------- */
  /**
   * Payroll for a period. format=furwell (everything), gusto (Gusto's "import hours" columns) or qbo
   * (QuickBooks Payroll timesheet import). Card tips taken through Furwell go on the paycheck.
   */
  r.get("/:businessId/exports/payroll.csv", can("reports.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate, format: z.enum(["furwell", "gusto", "qbo"]).default("furwell") }));
    const b = c.get("business");
    if (q.format !== "furwell") requireFeature(deps, b, "payrollExports");
    const ts = await timesheet(deps, b, q.from, q.to);
    const from = zonedToUtc(q.from, 0, b.timezone), to = zonedToUtc(addDaysIso(q.to, 1), 0, b.timezone);
    const svc = await db.select({ staffId: appointments.staffId, rev: sql<number>`coalesce(sum(${appointments.subtotal}), 0)::int` }).from(appointments).where(and(eq(appointments.businessId, b.id), eq(appointments.status, "completed"), sql`coalesce(${appointments.completedAt}, ${appointments.startsAt}) >= ${from.toISOString()}::timestamptz and coalesce(${appointments.completedAt}, ${appointments.startsAt}) < ${to.toISOString()}::timestamptz`)).groupBy(appointments.staffId);
    const tips = await db.select({ staffId: payments.staffId, t: sql<number>`coalesce(sum(${payments.amount}), 0)::int` }).from(payments).where(and(eq(payments.businessId, b.id), eq(payments.kind, "tip"), gte(payments.createdAt, from), lt(payments.createdAt, to))).groupBy(payments.staffId);
    const team = await db.select().from(staff).where(eq(staff.businessId, b.id));
    const HEAD = {
      furwell: ["Employee", "Period start", "Period end", "Regular hours", "Overtime hours", "Hourly rate", "Hourly pay", "Commission %", "Service revenue", "Commission", "Tips", "Gross pay"],
      gusto: ["last_name", "first_name", "regular_hours", "overtime_hours", "double_overtime_hours", "bonus", "commission", "paycheck_tips", "cash_tips", "reimbursement"],
      qbo: ["Employee", "Pay period start", "Pay period end", "Regular pay hours", "Overtime hours", "Commission", "Paycheck tips"],
    } as const;
    const rows: (string | number)[][] = [[...HEAD[q.format]]];
    const money = (cents: number) => (cents / 100).toFixed(2);
    for (const s of team) {
      const t = ts.find((x) => x.staffId === s.id)!;
      const rev = svc.find((x) => x.staffId === s.id)?.rev ?? 0;
      const com = Math.round((rev * s.commissionPct) / 100);
      const tip = tips.find((x) => x.staffId === s.id)?.t ?? 0;
      const reg = (t.regularMin / 60).toFixed(2), ot = (t.overtimeMin / 60).toFixed(2);
      const [first, ...rest] = s.name.trim().split(/\s+/);
      if (q.format === "gusto") rows.push([rest.join(" "), first ?? "", reg, ot, "0.00", "0.00", money(com), money(tip), "0.00", "0.00"]);
      else if (q.format === "qbo") rows.push([s.name, q.from, q.to, reg, ot, money(com), money(tip)]);
      else rows.push([s.name, q.from, q.to, reg, ot, $(s.hourlyRate), $(t.hourlyPay), s.commissionPct, $(rev), $(com), $(tip), $(t.hourlyPay + com + tip)]);
    }
    const suffix = q.format === "furwell" ? "" : `-${q.format}`;
    return c.body(csv(rows), 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="payroll${suffix}-${q.from}-to-${q.to}.csv"` });
  });
  r.get("/:businessId/exports/sales.csv", can("reports.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate }));
    const b = c.get("business");
    const rows = await db.select({ i: invoices, first: clients.firstName, last: clients.lastName }).from(invoices).leftJoin(clients, eq(clients.id, invoices.clientId))
      .where(and(eq(invoices.businessId, b.id), gte(invoices.createdAt, zonedToUtc(q.from, 0, b.timezone)), lt(invoices.createdAt, zonedToUtc(addDaysIso(q.to, 1), 0, b.timezone)))).orderBy(asc(invoices.createdAt));
    const out: (string | number)[][] = [["Date", "Invoice", "Client", "Item", "Type", "Qty", "Unit price", "Line amount", "Invoice discount", "Invoice tax", "Invoice tip", "Invoice total", "Paid", "Status"]];
    for (const { i, first, last } of rows) for (const [k, l] of i.lines.entries()) out.push([zonedParts(i.createdAt, b.timezone).date, i.number, `${first ?? ""} ${last ?? ""}`.trim(), l.name, l.kind, l.qty, $(l.unitPrice), $(l.amount), k ? "" : $(i.discount), k ? "" : $(i.tax), k ? "" : $(i.tip), k ? "" : $(i.total), k ? "" : $(i.paid), i.status]);
    return c.body(csv(out), 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="sales-${q.from}-to-${q.to}.csv"` });
  });

  /* ------------------------------------- QuickBooks ------------------------------------- */
  r.get("/:businessId/integrations/qbo", can("business.manage"), (c) => {
    const q = c.get("business").qbo;
    const composio = !!deps.composio?.toolkits.includes("quickbooks");
    return c.json({ available: composio || qboConfigured(), via: q ? (q.via ?? "native") : composio ? "composio" : "native", connected: !!q, syncedThrough: q?.syncedThrough ?? null, lastError: q?.lastError ?? null });
  });
  r.post("/:businessId/integrations/qbo/connect", can("billing.manage"), async (c) => {
    const b = c.get("business");
    requireFeature(deps, b, "quickbooks");
    // Composio first; Furwell's own Intuit app only when Composio doesn't offer QuickBooks.
    if (deps.composio?.toolkits.includes("quickbooks")) return c.json(await deps.composio.link(b.id, "quickbooks", `${deps.config.webUrl}/dashboard/${b.id}/settings?connected=quickbooks`));
    return c.json({ url: qboAuthUrl(deps, b.id) });
  });
  r.post("/:businessId/integrations/qbo/sync", can("business.manage"), async (c) => c.json(await syncQbo(deps, c.get("business"))));
  r.post("/:businessId/integrations/qbo/disconnect", can("billing.manage"), async (c) => {
    await db.update(businesses).set({ qbo: null }).where(eq(businesses.id, c.get("business").id));
    return c.json({ ok: true });
  });

  /* -------------------------------------- dispatch -------------------------------------- */
  r.post("/:businessId/dispatch/yard", can("calendar.manage"), async (c) => {
    const p = await body(c, z.object({ date: isoDate }));
    return c.json({ assigned: await dispatchYard(deps, c.get("business"), p.date) });
  });

  return r;
}

const giftEmail = (deps: Deps, b: Business, g: typeof giftCards.$inferSelect) =>
  `${g.recipientName ? `Hi ${g.recipientName}! ` : ""}You've got a $${(g.initial / 100).toFixed(2)} gift card for ${b.name}.${g.message ? `\n\n"${g.message}"` : ""}\n\nCode: ${g.code}\nView or print it: ${deps.config.webUrl}/gift/${g.id}\nBook: ${deps.config.webUrl}/b/${b.slug}`;

/** Customer side: buy gift cards, check promo codes, waitlist, push tokens, and pets' care schedules. */
export function parityPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  const bySlug = async (slug: string) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, slug) });
    if (!b) throw notFound("Business");
    return b;
  };

  r.get("/businesses/:slug/promo", async (c) => {
    const q = query(c, z.object({ code: z.string().min(2).max(40), serviceIds: z.string().max(2000).default(""), subtotal: z.coerce.number().int().min(0).default(0) }));
    const b = await bySlug(c.req.param("slug"));
    const ids = q.serviceIds.split(",").filter(Boolean);
    const svcLines = ids.length ? ids.map((id) => ({ serviceId: id, amount: Math.round(q.subtotal / ids.length) })) : [{ serviceId: null, amount: q.subtotal }];
    const r2 = await checkPromo(deps, b, q.code, null, svcLines);
    return c.json({ code: r2.promo.code, kind: r2.promo.kind, value: r2.promo.value, discount: r2.discount, firstVisitOnly: r2.promo.firstVisitOnly });
  });

  /** Buy a gift card by card. Pending until Stripe confirms; then it's emailed to the recipient. */
  r.post("/businesses/:slug/gift-cards", async (c) => {
    const p = await body(c, z.object({ amount: cents.min(1000).max(100_000), purchaserEmail: z.string().email(), recipientName: z.string().max(80).optional(), recipientEmail: z.string().email().optional(), message: z.string().max(500).optional() }));
    const b = await bySlug(c.req.param("slug"));
    if (!b.stripeAccountId) throw new HttpError(409, `${b.name} isn't selling gift cards online yet.`, "stripe_not_connected");
    const [g] = await db.insert(giftCards).values({ businessId: b.id, code: newGiftCode(), initial: p.amount, balance: p.amount, status: "pending", purchaserEmail: p.purchaserEmail.toLowerCase(), recipientName: p.recipientName, recipientEmail: p.recipientEmail?.toLowerCase(), message: p.message ?? "" }).returning();
    const pi = await deps.payments.createPaymentIntent({ amount: p.amount, currency: "usd", destination: b.stripeAccountId, applicationFee: await (await import("../services/usage.ts")).planCardFee(deps, b, p.amount), description: `${b.name} gift card`, metadata: { businessId: b.id, giftCardId: g!.id } });
    await db.update(giftCards).set({ stripePaymentIntentId: pi.id }).where(eq(giftCards.id, g!.id));
    return c.json({ giftCardId: g!.id, clientSecret: pi.clientSecret }, 201);
  });
  r.post("/gift-cards/:id/confirm", async (c) => c.json(await confirmGiftCard(deps, c.req.param("id"))));
  r.get("/gift-cards/:id", async (c) => {
    const [row] = await db.select({ g: giftCards, b: { name: businesses.name, slug: businesses.slug } }).from(giftCards).innerJoin(businesses, eq(businesses.id, giftCards.businessId)).where(eq(giftCards.id, c.req.param("id")));
    if (!row || row.g.status === "pending") throw notFound("Gift card");
    return c.json({ code: row.g.code, initial: row.g.initial, balance: row.g.balance, status: row.g.status, recipientName: row.g.recipientName, message: row.g.message, business: row.b });
  });
  r.get("/businesses/:slug/gift-cards/balance", async (c) => {
    const q = query(c, z.object({ code: z.string().min(4).max(40) }));
    const g = await findGiftCard(deps, (await bySlug(c.req.param("slug"))).id, q.code);
    if (!g || g.status !== "active") throw notFound("Gift card");
    return c.json({ balance: g.balance });
  });

  /* ------------------------------- waitlist (customer) ------------------------------- */
  r.use("/me/*", authed(deps));
  const myClient = async (b: Business, user: Env["Variables"]["user"]) => {
    const cl = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.userId, user.id)) });
    if (cl) return cl;
    const [first, ...rest] = (user.name || user.email.split("@")[0]!).split(" ");
    return (await db.insert(clients).values({ businessId: b.id, userId: user.id, email: user.email, phone: user.phone, firstName: first ?? "Client", lastName: rest.join(" "), source: "booking_link" }).returning())[0]!;
  };
  r.post("/me/businesses/:slug/waitlist", async (c) => {
    const p = await body(c, z.object({ petIds: z.array(uuid).min(1).max(5), serviceIds: z.array(uuid).min(1).max(10), staffId: uuid.nullable().optional(), dateFrom: isoDate, dateTo: isoDate, partOfDay: z.enum(["any", "morning", "afternoon"]).default("any") }));
    const b = await bySlug(c.req.param("slug"));
    if (p.dateTo < p.dateFrom) throw new HttpError(400, "The end date is before the start date.", "validation");
    const cl = await myClient(b, c.get("user"));
    const own = await db.select({ id: pets.id }).from(pets).where(and(inArray(pets.id, p.petIds), eq(pets.clientId, cl.id)));
    if (own.length !== p.petIds.length) throw new HttpError(400, "Those aren't your pets.", "bad_pets");
    const [row] = await db.insert(waitlistEntries).values({ ...p, staffId: p.staffId ?? null, businessId: b.id, clientId: cl.id }).returning();
    await notifyStaff(deps, b.id, "New waitlist request", `${cl.firstName} wants ${p.dateFrom}${p.dateTo !== p.dateFrom ? `–${p.dateTo}` : ""} (${p.partOfDay}).`).catch(() => 0);
    return c.json({ entry: row }, 201);
  });
  r.get("/me/waitlist", async (c) => {
    const rows = await db.select({ w: waitlistEntries, business: { name: businesses.name, slug: businesses.slug, timezone: businesses.timezone } }).from(waitlistEntries).innerJoin(clients, eq(clients.id, waitlistEntries.clientId)).innerJoin(businesses, eq(businesses.id, waitlistEntries.businessId))
      .where(and(eq(clients.userId, c.get("user").id), inArray(waitlistEntries.status, ["waiting", "offered"]))).orderBy(asc(waitlistEntries.dateFrom));
    return c.json({ waitlist: rows.map((x) => ({ ...x.w, business: x.business })) });
  });
  const ownEntry = async (id: string, userId: string) => {
    const [row] = await db.select({ w: waitlistEntries, b: businesses }).from(waitlistEntries).innerJoin(clients, eq(clients.id, waitlistEntries.clientId)).innerJoin(businesses, eq(businesses.id, waitlistEntries.businessId)).where(and(eq(waitlistEntries.id, id), eq(clients.userId, userId)));
    if (!row) throw notFound("Waitlist request");
    return row;
  };
  r.post("/me/waitlist/:id/accept", async (c) => {
    const { w, b } = await ownEntry(c.req.param("id"), c.get("user").id);
    const res = await acceptOffer(deps, b, w);
    if (!res.ok) throw new HttpError(409, res.reason, "offer_gone");
    return c.json({ appointmentId: res.appointment.id });
  });
  r.post("/me/waitlist/:id/decline", async (c) => {
    const { w, b } = await ownEntry(c.req.param("id"), c.get("user").id);
    if (w.status === "offered" && w.offer) {
      await db.update(waitlistEntries).set({ status: "waiting", offer: null, offerExpiresAt: null, declined: [...w.declined, w.offer.start] }).where(eq(waitlistEntries.id, w.id));
      const { offerOpening } = await import("../services/waitlist.ts");
      const local = zonedParts(new Date(w.offer.start), b.timezone);
      await offerOpening(deps, b, local.date, local.minutes);
    }
    return c.json({ ok: true });
  });
  r.delete("/me/waitlist/:id", async (c) => {
    const { w } = await ownEntry(c.req.param("id"), c.get("user").id);
    await db.update(waitlistEntries).set({ status: "cancelled" }).where(eq(waitlistEntries.id, w.id));
    return c.body(null, 204);
  });

  /* ------------------------------------- push tokens ------------------------------------- */
  r.post("/me/push-tokens", async (c) => {
    const p = await body(c, z.object({ token: z.string().min(10).max(300), platform: z.enum(["ios", "android", "web"]).default("ios"), audience: z.enum(["customer", "staff"]).default("customer") }));
    await db.insert(pushTokens).values({ ...p, userId: c.get("user").id }).onConflictDoUpdate({ target: pushTokens.token, set: { userId: c.get("user").id, audience: p.audience, platform: p.platform } });
    return c.json({ ok: true });
  });
  r.delete("/me/push-tokens", async (c) => {
    const p = await body(c, z.object({ token: z.string().min(10).max(300) }));
    await db.delete(pushTokens).where(and(eq(pushTokens.token, p.token), eq(pushTokens.userId, c.get("user").id)));
    return c.body(null, 204);
  });

  /* --------------------------- care schedule from the customer --------------------------- */
  r.get("/me/businesses/:slug/pets/:petId/care", async (c) => {
    const b = await bySlug(c.req.param("slug"));
    const cl = await myClient(b, c.get("user"));
    const pet = await db.query.pets.findFirst({ where: and(eq(pets.id, c.req.param("petId")), eq(pets.clientId, cl.id)) });
    if (!pet) throw notFound("Pet");
    return c.json({ items: await db.select().from(careItems).where(and(eq(careItems.petId, pet.id), eq(careItems.active, true))) });
  });
  r.put("/me/businesses/:slug/pets/:petId/care", async (c) => {
    const p = await body(c, z.object({ items: z.array(z.object({ kind: z.enum(["feeding", "medication"]), name: z.string().min(1).max(80), amount: z.string().max(60).default(""), instructions: z.string().max(500).default(""), times: z.array(z.number().int().min(0).max(1439)).min(1).max(8) })).max(12) }));
    const b = await bySlug(c.req.param("slug"));
    const cl = await myClient(b, c.get("user"));
    const pet = await db.query.pets.findFirst({ where: and(eq(pets.id, c.req.param("petId")), eq(pets.clientId, cl.id)) });
    if (!pet) throw notFound("Pet");
    await db.update(careItems).set({ active: false }).where(eq(careItems.petId, pet.id));
    const rows = p.items.length ? await db.insert(careItems).values(p.items.map((i) => ({ ...i, businessId: b.id, petId: pet.id }))).returning() : [];
    return c.json({ items: rows });
  });

  return r;
}

/** Activates a gift card once Stripe says the payment went through (also called by the webhook). */
export async function confirmGiftCard(deps: Deps, id: string) {
  const g = await deps.db.query.giftCards.findFirst({ where: eq(giftCards.id, id) });
  if (!g) throw notFound("Gift card");
  if (g.status !== "pending" || !g.stripePaymentIntentId) return { status: g.status };
  const pi = await deps.payments.retrievePaymentIntent(g.stripePaymentIntentId);
  if (pi.status !== "succeeded" || pi.metadata.giftCardId !== g.id) return { status: "pending" };
  const [row] = await deps.db.update(giftCards).set({ status: "active" }).where(and(eq(giftCards.id, g.id), eq(giftCards.status, "pending"))).returning();
  if (!row) return { status: "active" };
  const b = (await deps.db.query.businesses.findFirst({ where: eq(businesses.id, g.businessId) }))!;
  await deps.db.insert(payments).values({ businessId: b.id, kind: "gift_card_sale", amount: g.initial, status: "succeeded", method: "card", stripeId: pi.id });
  const to = g.recipientEmail ?? g.purchaserEmail;
  if (to) await deps.notify.email(to, `A ${b.name} gift card${g.recipientEmail ? " for you" : ""}`, giftEmail(deps, b, row));
  if (g.recipientEmail && g.purchaserEmail) await deps.notify.email(g.purchaserEmail, "Your gift card was sent", `We emailed the ${b.name} gift card to ${g.recipientEmail}. Code: ${row.code}`);
  return { status: "active", code: row.code };
}

/** Reserve with Google booking server v3 + feeds, behind HTTP Basic auth (GOOGLE_PARTNER_USER / GOOGLE_PARTNER_PASSWORD). */
export function googleRoutes(deps: Deps) {
  const r = new Hono<Env>();
  r.use("*", async (c, next) => {
    if (!checkGoogleAuth(c.req.header("authorization"))) return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  r.post("/v3/HealthCheck", (c) => c.json({}));
  r.post("/v3/CheckAvailability", async (c) => c.json(await checkAvailability(deps, (await c.req.json()).slot)));
  r.post("/v3/CreateBooking", async (c) => c.json(await createGoogleBooking(deps, await c.req.json())));
  r.post("/v3/UpdateBooking", async (c) => c.json(await updateGoogleBooking(deps, await c.req.json())));
  r.post("/v3/GetBookingStatus", async (c) => c.json(await googleBookingStatus(deps, (await c.req.json()).booking_id)));
  r.post("/v3/ListBookings", async (c) => {
    const { user_id } = await c.req.json();
    const rows = await deps.db.select().from(appointments).where(and(sql`${appointments.googleBookingId} is not null`, sql`${appointments.customerNotes} like ${`%${String(user_id).replace(/[%_]/g, "")}%`}`)).limit(50);
    return c.json({ bookings: rows.map((a) => ({ booking_id: a.googleBookingId, status: a.status === "cancelled" ? "CANCELED" : "CONFIRMED" })) });
  });
  r.get("/feeds/:kind", async (c) => {
    const f = await googleFeeds(deps);
    const kind = c.req.param("kind").replace(/\.json$/, "") as keyof typeof f;
    if (!(kind in f)) throw notFound("Feed");
    return c.json({ metadata: { processing_instruction: "PROCESS_AS_COMPLETE", shard_number: 0, total_shards: 1, generation_timestamp: Math.floor(Date.now() / 1000) }, [kind === "merchants" ? "merchant" : kind === "services" ? "service" : "availability"]: f[kind] });
  });
  return r;
}

/** QuickBooks OAuth callback (public; state is signed). */
export function integrationRoutes(deps: Deps) {
  const r = new Hono<Env>();
  r.get("/qbo/callback", async (c) => {
    const q = query(c, z.object({ code: z.string(), realmId: z.string(), state: z.string() }));
    const bid = await qboCallback(deps, q);
    return c.redirect(`${deps.config.webUrl}/dashboard/${bid}/settings?qbo=connected`);
  });
  return r;
}

