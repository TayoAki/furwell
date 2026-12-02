/**
 * Event jobs (balloon decor and other quote work): one install on the event day in a time window, an optional
 * takedown later, a cap on jobs per day, a deposit to hold the date and the balance collected before the event.
 * An install is an appointment with careType "event" and no parent; a takedown is one whose parentId is the install.
 */
import { addDaysIso, DEFAULT_EVENT_SETTINGS, dayOpen, materialsList, quoteTotals, zonedToUtc, type EventSettings, type Material, type OfferLine } from "@furwell/core";
import { and, asc, eq, gte, inArray, isNull, lte, notInArray, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointmentItems, appointments, clients, payments, quotes, services } from "../db/schema.ts";
import { newRef } from "../lib/crypto.ts";
import { HttpError, notFound, pgConflict } from "../lib/http.ts";
import { once, sendToClient } from "./messaging.ts";
import { notifyStaff } from "./push.ts";
import { platformFee } from "@furwell/core";

const INACTIVE = ["cancelled", "no_show"] as ("cancelled" | "no_show")[];
type Db = Deps["db"];
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const todayOf = (deps: Pick<Deps, "now">, b: Pick<Business, "timezone">) => new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(deps.now?.() ?? new Date());

export const eventSettingsOf = (b: Pick<Business, "settings">): EventSettings => ({ ...DEFAULT_EVENT_SETTINGS, ...(b.settings.events ?? {}) });

/** Installs booked on a day (takedowns don't count against the limit). */
export async function jobsOn(db: Db, businessId: string, day: string) {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(appointments).where(and(
    eq(appointments.businessId, businessId), eq(appointments.careType, "event"), isNull(appointments.parentId), eq(appointments.checkIn, day), notInArray(appointments.status, INACTIVE)));
  return row?.n ?? 0;
}

/** Which days are open for a new job, with the reason when not. */
export async function eventDays(deps: Deps, b: Business, from: string, days: number) {
  const s = eventSettingsOf(b);
  const today = todayOf(deps, b);
  const to = addDaysIso(from, days - 1);
  const rows = await deps.db.select({ day: appointments.checkIn, n: sql<number>`count(*)::int` }).from(appointments).where(and(
    eq(appointments.businessId, b.id), eq(appointments.careType, "event"), isNull(appointments.parentId), gte(appointments.checkIn, from), lte(appointments.checkIn, to), notInArray(appointments.status, INACTIVE),
  )).groupBy(appointments.checkIn);
  return Array.from({ length: days }, (_, i) => {
    const date = addDaysIso(from, i);
    const booked = rows.find((r) => r.day === date)?.n ?? 0;
    return { date, booked, ...dayOpen(date, today, booked, s), spotsLeft: s.maxJobsPerDay > 0 ? Math.max(0, s.maxJobsPerDay - booked) : null };
  });
}

const REASON: Record<string, string> = {
  past: "That date has passed.",
  too_soon: "That's too soon for us to prepare. Please pick a later date.",
  blackout: "We're not taking jobs that day.",
  full: "We're fully booked that day.",
};

export interface EventJobInput {
  clientId: string;
  date: string;
  lines: OfferLine[];
  installFromMin?: number | null;
  readyByMin?: number | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  details?: Record<string, string | string[]>;
  notes?: string;
  discount?: number;
  taxPct?: number;
  depositPct?: number;
  takedown?: { date: string; fromMin?: number | null } | null;
  source: "marketplace" | "booking_link" | "staff";
  createdByUserId?: string;
  /** Staff can book past the daily limit or a blackout (never in the past). */
  force?: boolean;
}

/** Books an install (and its takedown). The day lock means the last open spot can't go to two customers. */
export async function bookEventJob(deps: Deps, b: Business, input: EventJobInput, tx0?: Db) {
  if (!b.careTypes.includes("event")) throw new HttpError(400, `${b.name} doesn't take event jobs.`, "care_type_unavailable");
  if (!input.lines.length) throw new HttpError(400, "Add at least one item.", "no_items");
  if (input.takedown && input.takedown.date < input.date) throw new HttpError(400, "Takedown can't be before the event.", "bad_dates");
  const client = await (tx0 ?? deps.db).query.clients.findFirst({ where: and(eq(clients.id, input.clientId), eq(clients.businessId, b.id)) });
  if (!client) throw notFound("Client");
  const s = eventSettingsOf(b);
  const isPublic = input.source !== "staff";
  const totals = quoteTotals(input.lines, { discount: input.discount, taxPct: input.taxPct, depositPct: input.depositPct ?? b.settings.depositPct });
  const run = async (tx: Db) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`event:${b.id}:${input.date}`}))`);
    const booked = await jobsOn(tx, b.id, input.date);
    const ok = dayOpen(input.date, todayOf(deps, b), booked, s);
    if (!ok.open && !(input.force && !isPublic && ok.reason !== "past")) throw new HttpError(409, REASON[ok.reason!]!, ok.reason === "full" ? "day_full" : ok.reason!);
    const startsAt = input.installFromMin != null ? zonedToUtc(input.date, input.installFromMin, b.timezone) : null;
    const endsAt = input.readyByMin != null ? zonedToUtc(input.date, input.readyByMin, b.timezone) : null;
    const [row] = await tx.insert(appointments).values({
      ref: newRef(), businessId: b.id, clientId: client.id, careType: "event",
      status: isPublic && !b.settings.autoConfirm ? "requested" : "confirmed",
      source: input.source, petCount: 0, checkIn: input.date, checkOut: input.date,
      startsAt, endsAt, readyByMin: input.readyByMin ?? null,
      address: input.address ?? null, lat: input.lat ?? null, lng: input.lng ?? null, details: input.details ?? null,
      subtotal: totals.total, depositDue: totals.deposit, promoDiscount: totals.discount,
      platformFee: input.source === "marketplace" ? platformFee(totals.total, deps.config.marketplaceFee) : 0,
      customerNotes: isPublic ? (input.notes ?? "") : "", staffNotes: isPublic ? "" : (input.notes ?? ""),
      createdByUserId: input.createdByUserId,
    }).returning();
    await tx.insert(appointmentItems).values([
      ...input.lines.map((l) => ({ appointmentId: row!.id, serviceId: l.serviceId ?? null, name: l.name, unitPrice: l.unitPrice, quantity: l.quantity, amount: Math.round(l.unitPrice * l.quantity) })),
      ...(totals.discount ? [{ appointmentId: row!.id, name: "Discount", unitPrice: -totals.discount, quantity: 1, amount: -totals.discount }] : []),
      ...(totals.tax ? [{ appointmentId: row!.id, name: `Tax (${input.taxPct}%)`, unitPrice: totals.tax, quantity: 1, amount: totals.tax }] : []),
    ]);
    let takedown: typeof row | null = null;
    if (input.takedown) {
      [takedown] = await tx.insert(appointments).values({
        ref: newRef(), businessId: b.id, clientId: client.id, careType: "event", status: row!.status, source: input.source, petCount: 0,
        parentId: row!.id, checkIn: input.takedown.date, checkOut: input.takedown.date,
        startsAt: input.takedown.fromMin != null ? zonedToUtc(input.takedown.date, input.takedown.fromMin, b.timezone) : null,
        address: input.address ?? null, lat: input.lat ?? null, lng: input.lng ?? null, subtotal: 0, createdByUserId: input.createdByUserId,
      }).returning();
    }
    return { appointment: row!, takedown, totals };
  };
  try {
    return tx0 ? await run(tx0) : await deps.db.transaction((tx) => run(tx as unknown as Db));
  } catch (e) {
    throw pgConflict(e) ?? e;
  }
}

/** The day's installs and takedowns with everything the crew needs: colors, photos, lines, venue, balance. */
export async function eventRun(deps: Deps, b: Business, day: string) {
  const rows = await deps.db.select().from(appointments).where(and(eq(appointments.businessId, b.id), eq(appointments.careType, "event"), eq(appointments.checkIn, day), notInArray(appointments.status, INACTIVE))).orderBy(asc(appointments.startsAt));
  if (!rows.length) return [];
  const parentIds = rows.map((r) => r.parentId ?? r.id);
  const [items, people, qs, parents] = await Promise.all([
    deps.db.select().from(appointmentItems).where(inArray(appointmentItems.appointmentId, parentIds)),
    deps.db.select().from(clients).where(inArray(clients.id, [...new Set(rows.map((r) => r.clientId))])),
    deps.db.select().from(quotes).where(inArray(quotes.appointmentId, parentIds)),
    deps.db.select().from(appointments).where(inArray(appointments.id, parentIds)),
  ]);
  const hm = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-US", { timeZone: b.timezone, hour: "numeric", minute: "2-digit" }).format(d) : null);
  return rows.map((a) => {
    const main = parents.find((p) => p.id === (a.parentId ?? a.id)) ?? a;
    const q = qs.find((x) => x.appointmentId === main.id);
    const c = people.find((p) => p.id === a.clientId);
    return {
      type: a.parentId ? ("takedown" as const) : ("install" as const),
      appointmentId: a.id, ref: main.ref, status: a.status,
      done: a.parentId ? a.status === "completed" : !!a.completedAt,
      from: hm(a.startsAt), readyBy: a.parentId ? null : hm(a.endsAt),
      address: a.address ?? c?.address ?? null,
      client: c ? { id: c.id, firstName: c.firstName, lastName: c.lastName, phone: c.phone } : null,
      items: items.filter((i) => i.appointmentId === main.id && i.amount >= 0 && !/^(Tax|Discount)\b/.test(i.name)).map((i) => ({ name: i.name, quantity: i.quantity })),
      details: main.details ?? q?.details ?? null,
      photos: q?.photos ?? [],
      venue: q?.venue ?? "",
      notes: main.customerNotes || main.staffNotes,
      proofPhotoUrl: a.proofPhotoUrl,
      balance: Math.max(0, main.subtotal - main.amountPaid),
      quoteToken: q?.token ?? null,
    };
  });
}

/** Crew steps: on the way, installed (with a photo), taken down. Each texts the customer once. */
export async function eventStep(deps: Deps, b: Business, id: string, step: "on_way" | "installed" | "taken_down", photoUrl?: string | null) {
  const a = await deps.db.query.appointments.findFirst({ where: and(eq(appointments.id, id), eq(appointments.businessId, b.id), eq(appointments.careType, "event")) });
  if (!a) throw notFound("Job");
  if (INACTIVE.includes(a.status as "cancelled")) throw new HttpError(400, "That job was cancelled.", "inactive");
  if (step === "taken_down" && !a.parentId) throw new HttpError(400, "Takedown is its own visit; mark that one.", "not_takedown");
  if (step === "installed" && a.parentId) throw new HttpError(400, "That's the takedown visit.", "is_takedown");
  const c = (await deps.db.query.clients.findFirst({ where: eq(clients.id, a.clientId) }))!;
  const now = deps.now?.() ?? new Date();
  let set: Partial<typeof appointments.$inferInsert>;
  let text: string;
  if (step === "on_way") {
    if (a.enRouteAt) return a;
    set = { enRouteAt: now, status: "in_progress" };
    text = `${b.name}: we're on the way to set up${a.parentId ? " for takedown" : ""}. See you soon!`;
  } else if (step === "installed") {
    if (a.completedAt) return a;
    set = { completedAt: now, status: "completed", proofPhotoUrl: photoUrl ?? a.proofPhotoUrl };
    const due = a.subtotal - a.amountPaid;
    text = `${b.name}: you're all set up! Enjoy your event.${photoUrl ? ` Photo: ${photoUrl}` : ""}${due > 0 ? ` Balance due: ${money(due)}.` : ""}`;
  } else {
    if (a.completedAt) return a;
    set = { completedAt: now, status: "completed", proofPhotoUrl: photoUrl ?? a.proofPhotoUrl };
    text = `${b.name}: we've taken everything down. Thanks for having us!`;
  }
  const [row] = await deps.db.update(appointments).set({ ...set, updatedAt: now }).where(eq(appointments.id, a.id)).returning();
  await sendToClient(deps, b, c, text, { source: `event_${step}` });
  return row!;
}

/** Shopping list for installs in a date range, with the order-by date for each job. */
export async function eventMaterials(deps: Deps, b: Business, from: string, to: string) {
  const s = eventSettingsOf(b);
  const jobs = await deps.db.select().from(appointments).where(and(eq(appointments.businessId, b.id), eq(appointments.careType, "event"), isNull(appointments.parentId), gte(appointments.checkIn, from), lte(appointments.checkIn, to), notInArray(appointments.status, INACTIVE))).orderBy(asc(appointments.checkIn));
  if (!jobs.length) return { jobs: [], materials: [] };
  const [items, svc, people] = await Promise.all([
    deps.db.select().from(appointmentItems).where(inArray(appointmentItems.appointmentId, jobs.map((j) => j.id))),
    deps.db.select({ id: services.id, materials: services.materials }).from(services).where(eq(services.businessId, b.id)),
    deps.db.select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName }).from(clients).where(inArray(clients.id, [...new Set(jobs.map((j) => j.clientId))])),
  ]);
  const recipes = new Map<string, Material[]>(svc.map((x) => [x.id, x.materials]));
  const withLines = jobs.map((j) => ({ j, lines: items.filter((i) => i.appointmentId === j.id && i.serviceId).map((i) => ({ name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, serviceId: i.serviceId })) }));
  return {
    jobs: withLines.map(({ j, lines }) => {
      const c = people.find((p) => p.id === j.clientId);
      return { appointmentId: j.id, ref: j.ref, date: j.checkIn, orderBy: addDaysIso(j.checkIn!, -s.materialsLeadDays), client: c ? `${c.firstName} ${c.lastName}`.trim() : "", materials: materialsList([{ lines }], recipes) };
    }),
    materials: materialsList(withLines, recipes),
  };
}

/** Before each event: charge the balance to the card on file, or text a pay link. Runs from automations. */
export async function runEventBalances(deps: Deps, b: Business, today: string) {
  if (!b.careTypes.includes("event")) return 0;
  const s = eventSettingsOf(b);
  const due = addDaysIso(today, s.balanceDueDays);
  const rows = await deps.db.select({ a: appointments, c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId)).where(and(
    eq(appointments.businessId, b.id), eq(appointments.careType, "event"), isNull(appointments.parentId), inArray(appointments.status, ["confirmed", "in_progress", "completed"]),
    gte(appointments.checkIn, today), lte(appointments.checkIn, due), sql`${appointments.subtotal} > ${appointments.amountPaid}`,
  ));
  let n = 0;
  for (const { a, c } of rows) {
    const balance = a.subtotal - a.amountPaid;
    const q = await deps.db.query.quotes.findFirst({ where: eq(quotes.appointmentId, a.id) });
    const link = q ? `${deps.config.webUrl}/q/${q.token}` : null;
    const sent = await once(deps, b.id, `event_balance:${a.id}`, async () => {
      if (c.stripeCustomerId && b.stripeAccountId && b.chargesEnabled) {
        try {
          const r = await deps.payments.chargeSaved({ customerId: c.stripeCustomerId, amount: balance, destination: b.stripeAccountId, applicationFee: await (await import("./usage.ts")).planCardFee(deps, b, balance), description: `${b.name} · ${a.ref} balance`, metadata: { appointmentId: a.id, businessId: b.id, ref: a.ref } });
          if (r.status === "succeeded") {
            await deps.db.update(appointments).set({ amountPaid: a.subtotal, paymentStatus: "paid", updatedAt: new Date() }).where(eq(appointments.id, a.id));
            await deps.db.insert(payments).values({ businessId: b.id, appointmentId: a.id, kind: "charge", amount: balance, stripeId: r.id, status: "succeeded" });
            return sendToClient(deps, b, c, `${b.name}: we charged the ${money(balance)} balance for ${a.checkIn} to your card on file. See you soon!`, { source: "event_balance", subject: `Receipt from ${b.name}` });
          }
        } catch { /* declined: fall through to the pay link */ }
      }
      return sendToClient(deps, b, c, `${b.name}: your ${money(balance)} balance for ${a.checkIn} is due.${link ? ` Pay here: ${link}` : " Reply here and we'll send a payment link."}`, { source: "event_balance", subject: `Balance due: ${b.name}` });
    });
    if (sent) n++;
  }
  return n;
}

/** Cancelling an install also cancels its takedown. */
export async function cancelTakedowns(deps: Deps, installId: string) {
  await deps.db.update(appointments).set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() }).where(and(eq(appointments.parentId, installId), notInArray(appointments.status, INACTIVE)));
}

export async function notifyNewJob(deps: Deps, b: Business, a: typeof appointments.$inferSelect, who: string) {
  await notifyStaff(deps, b.id, "New job booked", `${who} · ${a.checkIn} · ${money(a.subtotal)}`, { data: { appointmentId: a.id, kind: "event" } }).catch(() => 0);
}
