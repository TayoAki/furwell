import { requireFeature } from "../services/usage.ts";
import { addDaysIso, haversineKm, isIsoDate, zonedToUtc, zoneContains } from "@furwell/core";
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { INDUSTRY_KEYS, type IndustryKey } from "@furwell/core";
import type { Deps, Env } from "../context.ts";
import { appointments, businesses, clientMemberships, clients, membershipPlans, memberships, organizations, orgMembers, payments, pets, recurringPlans, reviews, serviceZones, services, staff, staffHours, users } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { locate } from "../services/routing.ts";
import { sizeForWeight } from "@furwell/core";

const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const uuid = z.string().uuid();

/* ------------------------------------- KPIs ------------------------------------- */

/** Business health for a date range: money, volume, retention, rebooking, no-shows, utilization, recurring revenue. */
export async function kpis(deps: Deps, b: typeof businesses.$inferSelect, fromDate: string, toDate: string) {
  const db = deps.db;
  const from = zonedToUtc(fromDate, 0, b.timezone);
  const to = zonedToUtc(addDaysIso(toDate, 1), 0, b.timezone);
  const at = sql`coalesce(${appointments.startsAt}, ${appointments.checkIn}::timestamptz)`;
  const inRange = and(eq(appointments.businessId, b.id), sql`${at} >= ${from.toISOString()}::timestamptz`, sql`${at} < ${to.toISOString()}::timestamptz`);
  const [vol] = await db.select({
    bookings: sql<number>`count(*)::int`,
    completed: sql<number>`count(*) filter (where ${appointments.status} = 'completed')::int`,
    noShows: sql<number>`count(*) filter (where ${appointments.status} = 'no_show')::int`,
    cancelled: sql<number>`count(*) filter (where ${appointments.status} in ('cancelled','skipped'))::int`,
    booked: sql<number>`coalesce(sum(${appointments.subtotal}) filter (where ${appointments.status} not in ('cancelled','no_show','skipped')), 0)::int`,
    clients: sql<number>`count(distinct ${appointments.clientId}) filter (where ${appointments.status} = 'completed')::int`,
  }).from(appointments).where(inRange);
  const [money] = await db.select({
    collected: sql<number>`coalesce(sum(case when ${payments.kind} = 'refund' then -${payments.amount} when ${payments.kind} = 'tip' then 0 else ${payments.amount} end), 0)::int`,
    tips: sql<number>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'tip'), 0)::int`,
  }).from(payments).where(and(eq(payments.businessId, b.id), gte(payments.createdAt, from), lt(payments.createdAt, to), eq(payments.status, "succeeded")));

  // New vs returning: a client is new if their first completed visit falls in the range.
  const nr = await db.execute<{ new_clients: number; returning_clients: number }>(sql`
    with firsts as (select client_id, min(coalesce(starts_at, check_in::timestamptz)) first from appointments where business_id = ${b.id} and status = 'completed' group by client_id),
    seen as (select distinct client_id from appointments where business_id = ${b.id} and status = 'completed' and coalesce(starts_at, check_in::timestamptz) >= ${from.toISOString()}::timestamptz and coalesce(starts_at, check_in::timestamptz) < ${to.toISOString()}::timestamptz)
    select count(*) filter (where f.first >= ${from.toISOString()}::timestamptz)::int new_clients, count(*) filter (where f.first < ${from.toISOString()}::timestamptz)::int returning_clients
    from seen s join firsts f using (client_id)`);
  // Retention: of clients seen in the 90 days before the range, how many came back during it.
  const ret = await db.execute<{ base: number; back: number }>(sql`
    with prior as (select distinct client_id from appointments where business_id = ${b.id} and status = 'completed' and coalesce(starts_at, check_in::timestamptz) >= ${new Date(from.getTime() - 90 * 86_400_000).toISOString()}::timestamptz and coalesce(starts_at, check_in::timestamptz) < ${from.toISOString()}::timestamptz)
    select count(*)::int base, count(*) filter (where exists (select 1 from appointments a where a.client_id = prior.client_id and a.status in ('completed','confirmed','requested','checked_in','in_progress','ready') and coalesce(a.starts_at, a.check_in::timestamptz) >= ${from.toISOString()}::timestamptz))::int back from prior`);
  // Rebooking: completed grooms in range whose client had a later grooming booked within 7 days of the visit.
  const rb = await db.execute<{ done: number; rebooked: number }>(sql`
    select count(*)::int done, count(*) filter (where exists (select 1 from appointments n where n.client_id = a.client_id and n.care_type = 'grooming' and n.starts_at > a.starts_at and n.created_at <= a.starts_at + interval '7 days' and n.status <> 'cancelled'))::int rebooked
    from appointments a where a.business_id = ${b.id} and a.care_type = 'grooming' and a.status = 'completed' and a.starts_at >= ${from.toISOString()}::timestamptz and a.starts_at < ${to.toISOString()}::timestamptz`);
  // Utilization: booked grooming minutes ÷ scheduled staff minutes.
  const hours = await db.select({ weekday: staffHours.weekday, mins: sql<number>`sum(${staffHours.endMin} - ${staffHours.startMin})::int` }).from(staffHours).innerJoin(staff, eq(staff.id, staffHours.staffId)).where(and(eq(staff.businessId, b.id), eq(staff.active, true))).groupBy(staffHours.weekday);
  let available = 0;
  for (let d = fromDate; d <= toDate; d = addDaysIso(d, 1)) available += hours.find((h) => h.weekday === new Date(`${d}T12:00:00Z`).getUTCDay())?.mins ?? 0;
  const [used] = await db.select({ mins: sql<number>`coalesce(sum(extract(epoch from (${appointments.endsAt} - ${appointments.startsAt})) / 60), 0)::int` }).from(appointments)
    .where(and(inRange, eq(appointments.careType, "grooming"), sql`${appointments.status} not in ('cancelled','no_show')`));
  // Recurring revenue: active yard plans (per month) + memberships.
  const [plansMrr] = await db.select({ n: sql<number>`count(*)::int`, mrr: sql<number>`coalesce(sum(${recurringPlans.pricePerVisit} * case ${recurringPlans.frequency} when 'weekly' then 4.33 when 'biweekly' then 2.17 when 'twice_weekly' then 8.67 when 'every_4_weeks' then 1.08 when 'monthly' then 1 else 0 end), 0)::int` }).from(recurringPlans).where(and(eq(recurringPlans.businessId, b.id), eq(recurringPlans.status, "active")));
  const [planChurn] = await db.select({ n: sql<number>`count(*)::int` }).from(recurringPlans).where(and(eq(recurringPlans.businessId, b.id), eq(recurringPlans.status, "cancelled")));
  const [memMrr] = await db.select({ n: sql<number>`count(*)::int`, mrr: sql<number>`coalesce(sum(${membershipPlans.monthlyPrice}), 0)::int` }).from(clientMemberships).innerJoin(membershipPlans, eq(membershipPlans.id, clientMemberships.planId)).where(and(eq(clientMemberships.businessId, b.id), eq(clientMemberships.status, "active")));
  const weekly = await db.execute<{ week: string; booked: number; visits: number }>(sql`
    select to_char(date_trunc('week', (coalesce(starts_at, check_in::timestamptz)) at time zone ${b.timezone}), 'YYYY-MM-DD') week, coalesce(sum(subtotal), 0)::int booked, count(*)::int visits
    from appointments where business_id = ${b.id} and status not in ('cancelled','no_show','skipped')
      and coalesce(starts_at, check_in::timestamptz) >= ${from.toISOString()}::timestamptz and coalesce(starts_at, check_in::timestamptz) < ${to.toISOString()}::timestamptz
    group by 1 order by 1`);
  const pct = (a: number, b2: number) => (b2 ? Math.round((a / b2) * 1000) / 10 : null);
  const r0 = ret.rows[0] ?? { base: 0, back: 0 };
  const rb0 = rb.rows[0] ?? { done: 0, rebooked: 0 };
  return {
    from: fromDate, to: toDate,
    revenue: { booked: vol!.booked, collected: money!.collected, tips: money!.tips, avgTicket: vol!.completed ? Math.round(vol!.booked / Math.max(1, vol!.bookings - vol!.cancelled - vol!.noShows)) : 0 },
    volume: { bookings: vol!.bookings, completed: vol!.completed, noShowRate: pct(vol!.noShows, vol!.bookings), cancelRate: pct(vol!.cancelled, vol!.bookings) },
    clients: { served: vol!.clients, new: nr.rows[0]?.new_clients ?? 0, returning: nr.rows[0]?.returning_clients ?? 0, retention90: pct(r0.back, r0.base), retentionBase: r0.base },
    rebookRate: pct(rb0.rebooked, rb0.done),
    utilization: pct(used!.mins, available),
    recurring: { yardPlans: plansMrr!.n, yardMrr: plansMrr!.mrr, plansCancelled: planChurn!.n, members: memMrr!.n, membershipMrr: memMrr!.mrr },
    weekly: weekly.rows,
  };
}

export function growthAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));

  /* ------------------------------------ reviews ------------------------------------ */
  r.get("/:businessId/reviews", can("clients.view"), async (c) => {
    const rows = await db.select({ r: reviews, u: { name: users.name, email: users.email }, a: { careType: appointments.careType, startsAt: appointments.startsAt, checkIn: appointments.checkIn } })
      .from(reviews).innerJoin(users, eq(users.id, reviews.userId)).innerJoin(appointments, eq(appointments.id, reviews.appointmentId))
      .where(eq(reviews.businessId, c.get("business").id)).orderBy(desc(reviews.createdAt)).limit(300);
    return c.json({ reviews: rows.map((x) => ({ ...x.r, author: x.u.name || x.u.email.split("@")[0], visit: x.a })) });
  });
  r.post("/:businessId/reviews/:id/reply", can("business.manage"), async (c) => {
    const p = await body(c, z.object({ reply: z.string().min(1).max(2000) }));
    const [row] = await db.update(reviews).set({ reply: p.reply, repliedAt: new Date() }).where(and(eq(reviews.id, c.req.param("id")), eq(reviews.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Review");
    const u = await db.query.users.findFirst({ where: eq(users.id, row.userId) });
    if (u) await deps.notify.email(u.email, `${c.get("business").name} replied to your review`, p.reply);
    return c.json({ review: row });
  });

  /* -------------------------------------- KPIs -------------------------------------- */
  r.get("/:businessId/reports/kpis", can("reports.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate }));
    return c.json(await kpis(deps, c.get("business"), q.from, q.to));
  });

  /* ------------------------------------ data import ------------------------------------ */
  r.post("/:businessId/import/clients", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ csv: z.string().min(1).max(5_000_000), dryRun: z.boolean().default(true) }));
    return c.json(await importClients(deps, c.get("business").id, p.csv, p.dryRun));
  });

  return r;
}

/* ------------------------------------- import ------------------------------------- */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); if (row.some((x) => x.trim())) rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** Header aliases from MoeGo, Gingr, PetPocketbook, Square and spreadsheets people keep by hand. */
const COLS: Record<string, string[]> = {
  firstName: ["first name", "firstname", "client first name", "owner first name", "first"],
  lastName: ["last name", "lastname", "client last name", "owner last name", "last", "surname"],
  fullName: ["name", "client", "client name", "owner", "owner name", "customer", "customer name", "full name"],
  email: ["email", "e-mail", "email address", "client email", "owner email"],
  phone: ["phone", "mobile", "cell", "phone number", "mobile phone", "cell phone", "client phone", "primary phone"],
  address: ["address", "street", "street address", "address 1", "address1"],
  city: ["city", "town"],
  zip: ["zip", "zip code", "postal code", "postcode", "zipcode"],
  notes: ["notes", "client notes", "comments"],
  petName: ["pet", "pet name", "pet names", "dog", "dog name", "animal name"],
  breed: ["breed", "pet breed"],
  weight: ["weight", "pet weight", "weight (lbs)", "weight lbs", "lbs"],
  petNotes: ["pet notes", "grooming notes", "groom notes"],
  tags: ["tags", "labels"],
};

export async function importClients(deps: Deps, businessId: string, csv: string, dryRun: boolean) {
  const db = deps.db;
  const rows = parseCsv(csv.replace(/^﻿/, ""));
  if (rows.length < 2) throw new HttpError(400, "The file needs a header row and at least one client.", "empty_csv");
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const idx: Record<string, number> = {};
  for (const [k, names] of Object.entries(COLS)) { const i = header.findIndex((h) => names.includes(h)); if (i >= 0) idx[k] = i; }
  if (idx.firstName === undefined && idx.fullName === undefined) throw new HttpError(400, "Couldn't find a name column (e.g. “First Name” or “Name”).", "no_name_column");
  const get = (r: string[], k: string) => (idx[k] !== undefined ? (r[idx[k]!] ?? "").trim() : "");
  const existing = await db.select({ id: clients.id, email: clients.email, phone: clients.phone }).from(clients).where(eq(clients.businessId, businessId));
  const digits = (s: string | null) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const byEmail = new Map(existing.filter((e) => e.email).map((e) => [e.email!.toLowerCase(), e.id]));
  const byPhone = new Map(existing.filter((e) => digits(e.phone)).map((e) => [digits(e.phone), e.id]));
  const out = { rows: rows.length - 1, created: 0, matched: 0, pets: 0, skipped: 0, errors: [] as string[], columns: Object.keys(idx), preview: [] as { name: string; email: string; phone: string; pets: string[]; action: string }[] };
  for (const [n, r] of rows.slice(1).entries()) {
    let first = get(r, "firstName"), last = get(r, "lastName");
    if (!first && get(r, "fullName")) { const parts = get(r, "fullName").split(/\s+/); first = parts[0] ?? ""; last = parts.slice(1).join(" "); }
    if (!first) { out.skipped++; out.errors.push(`Row ${n + 2}: no name`); continue; }
    const email = get(r, "email").toLowerCase() || null;
    const phone = get(r, "phone") || null;
    const petNames = get(r, "petName").split(/[;,/&]| and /).map((s) => s.trim()).filter(Boolean);
    const found = (email && byEmail.get(email)) || (digits(phone) && byPhone.get(digits(phone))) || null;
    if (out.preview.length < 15) out.preview.push({ name: `${first} ${last}`.trim(), email: email ?? "", phone: phone ?? "", pets: petNames, action: found ? "add pets to existing" : "new client" });
    if (dryRun) { found ? out.matched++ : out.created++; out.pets += petNames.length; continue; }
    let clientId = found;
    if (!clientId) {
      const address = [get(r, "address"), get(r, "city")].filter(Boolean).join(", ") || null;
      const [cl] = await db.insert(clients).values({ businessId, firstName: first, lastName: last, email, phone, address, zip: get(r, "zip") || null, notes: get(r, "notes"), tags: get(r, "tags") ? get(r, "tags").split(/[;,]/).map((t) => t.trim()).filter(Boolean).slice(0, 20) : [], source: "staff" }).returning();
      clientId = cl!.id; out.created++;
      if (email) byEmail.set(email, clientId);
      if (digits(phone)) byPhone.set(digits(phone), clientId);
    } else out.matched++;
    const have = await db.select({ name: pets.name }).from(pets).where(eq(pets.clientId, clientId));
    const weight = Number.parseFloat(get(r, "weight")) || null;
    for (const name of petNames) {
      if (have.some((h) => h.name.toLowerCase() === name.toLowerCase())) continue;
      await db.insert(pets).values({ businessId, clientId, name, breed: petNames.length === 1 ? get(r, "breed") : "", weightLb: petNames.length === 1 ? weight : null, size: petNames.length === 1 && weight ? sizeForWeight(weight) : "medium", groomingNotes: petNames.length === 1 ? get(r, "petNotes") : "" });
      out.pets++;
    }
  }
  return { ...out, dryRun };
}

/* ------------------------------ organizations (multi-location) ------------------------------ */

export function orgRoutes(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  const ownedOrg = async (orgId: string, userId: string) => {
    const m = await db.query.orgMembers.findFirst({ where: and(eq(orgMembers.orgId, orgId), eq(orgMembers.userId, userId)) });
    if (!m) throw notFound("Organization");
    return m;
  };
  /** Create an org from locations you own. */
  r.post("/", async (c) => {
    const p = await body(c, z.object({ name: z.string().min(2).max(80), businessIds: z.array(uuid).min(1).max(500) }));
    const u = c.get("user");
    const owned = await db.select({ id: memberships.businessId }).from(memberships).where(and(eq(memberships.userId, u.id), eq(memberships.role, "owner"), inArray(memberships.businessId, p.businessIds)));
    if (owned.length !== new Set(p.businessIds).size) throw new HttpError(403, "You can only group businesses you own.", "forbidden");
    // One dashboard across locations is a Pro feature, for every business in the group.
    for (const bz of await db.select().from(businesses).where(inArray(businesses.id, p.businessIds))) requireFeature(deps, bz, "multiLocation");
    const org = await db.transaction(async (tx) => {
      const [o] = await tx.insert(organizations).values({ name: p.name, ownerUserId: u.id }).returning();
      await tx.insert(orgMembers).values({ orgId: o!.id, userId: u.id, role: "admin" });
      await tx.update(businesses).set({ orgId: o!.id }).where(inArray(businesses.id, p.businessIds));
      return o!;
    });
    return c.json({ org }, 201);
  });
  r.get("/", async (c) => {
    const rows = await db.select({ o: organizations, role: orgMembers.role }).from(orgMembers).innerJoin(organizations, eq(organizations.id, orgMembers.orgId)).where(eq(orgMembers.userId, c.get("user").id));
    return c.json({ orgs: rows.map((x) => ({ ...x.o, role: x.role })) });
  });
  r.post("/:orgId/businesses", async (c) => {
    const p = await body(c, z.object({ businessId: uuid }));
    const u = c.get("user");
    const m = await ownedOrg(c.req.param("orgId"), u.id);
    if (m.role !== "admin") throw new HttpError(403, "Only org admins can add locations.", "forbidden");
    const own = await db.query.memberships.findFirst({ where: and(eq(memberships.userId, u.id), eq(memberships.businessId, p.businessId), eq(memberships.role, "owner")) });
    if (!own) throw new HttpError(403, "You can only add businesses you own.", "forbidden");
    await db.update(businesses).set({ orgId: m.orgId }).where(eq(businesses.id, p.businessId));
    return c.json({ ok: true });
  });
  /** Admins see and run every location; viewers see the org rollup only. */
  r.post("/:orgId/members", async (c) => {
    const p = await body(c, z.object({ email: z.string().email(), role: z.enum(["admin", "viewer"]) }));
    const m = await ownedOrg(c.req.param("orgId"), c.get("user").id);
    if (m.role !== "admin") throw new HttpError(403, "Only org admins can add people.", "forbidden");
    const email = p.email.toLowerCase();
    let u = await db.query.users.findFirst({ where: eq(users.email, email) });
    if (!u) [u] = await db.insert(users).values({ email }).returning();
    await db.insert(orgMembers).values({ orgId: m.orgId, userId: u!.id, role: p.role }).onConflictDoUpdate({ target: [orgMembers.orgId, orgMembers.userId], set: { role: p.role } });
    return c.json({ ok: true }, 201);
  });
  r.get("/:orgId/summary", async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate }));
    const m = await ownedOrg(c.req.param("orgId"), c.get("user").id);
    const org = await db.query.organizations.findFirst({ where: eq(organizations.id, m.orgId) });
    const locs = await db.select().from(businesses).where(eq(businesses.orgId, m.orgId)).orderBy(asc(businesses.name));
    const per = await Promise.all(locs.map(async (b) => {
      const k = await kpis(deps, b, q.from, q.to);
      return { id: b.id, name: b.name, city: b.city, kind: b.kind, rating: b.ratingAvg, reviews: b.ratingCount, booked: k.revenue.booked, collected: k.revenue.collected, bookings: k.volume.bookings, noShowRate: k.volume.noShowRate, newClients: k.clients.new, retention90: k.clients.retention90, rebookRate: k.rebookRate, utilization: k.utilization, recurringMrr: k.recurring.yardMrr + k.recurring.membershipMrr };
    }));
    const sum = (f: (x: (typeof per)[number]) => number) => per.reduce((t, x) => t + f(x), 0);
    return c.json({ org: { id: org!.id, name: org!.name, role: m.role }, from: q.from, to: q.to, locations: per, totals: { booked: sum((x) => x.booked), collected: sum((x) => x.collected), bookings: sum((x) => x.bookings), newClients: sum((x) => x.newClients), recurringMrr: sum((x) => x.recurringMrr) } });
  });
  return r;
}

/* ----------------------------------- marketplace ----------------------------------- */

/** Marketplace search: near a place (address/ZIP/coords), by care type, rating, price; mobile pros that cover the spot are included. */
export function marketplace(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.get("/marketplace/search", async (c) => {
    const q = query(c, z.object({
      where: z.string().max(200).optional(), lat: z.coerce.number().optional(), lng: z.coerce.number().optional(),
      careType: z.enum(["grooming", "boarding", "daycare", "scoop", "rental", "event"]).optional(), q: z.string().max(80).optional(),
      industry: z.enum(INDUSTRY_KEYS as [IndustryKey, ...IndustryKey[]]).default("pets"), radiusKm: z.coerce.number().min(1).max(200).default(30), minRating: z.coerce.number().min(0).max(5).optional(),
      mobileOnly: z.coerce.boolean().optional(), sort: z.enum(["best", "distance", "rating", "price"]).default("best"),
    }));
    let point = q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : null;
    let zip: string | null = null;
    if (!point && q.where) { const g = await locate(deps, { address: q.where, zip: /^\d{5}$/.test(q.where.trim()) ? q.where.trim() : undefined }); point = g.lat != null && g.lng != null ? { lat: g.lat, lng: g.lng } : null; zip = g.zip; }
    const like = q.q ? `%${q.q.replace(/[%_]/g, "")}%` : null;
    const list = await db.select().from(businesses).where(and(
      eq(businesses.listed, true),
      // The marketplace is per trade (pets by default), so a pet owner never sees a lawn company.
      eq(businesses.industry, q.industry),
      q.careType ? sql`${q.careType}::care_type = any(${businesses.careTypes})` : undefined,
      like ? sql`(${businesses.name} ilike ${like} or ${businesses.city} ilike ${like} or ${businesses.description} ilike ${like})` : undefined,
      q.minRating ? gte(businesses.ratingAvg, q.minRating) : undefined,
      q.mobileOnly ? inArray(businesses.kind, ["mobile", "hybrid", "scooper"]) : undefined,
    )).limit(500);
    const ids = list.map((b) => b.id);
    const [zones, prices] = ids.length ? await Promise.all([
      db.select().from(serviceZones).where(and(inArray(serviceZones.businessId, ids), eq(serviceZones.active, true))),
      db.select({ businessId: services.businessId, from: sql<number>`min((${services.price}->>'small')::int)::int` }).from(services).where(and(inArray(services.businessId, ids), eq(services.active, true), eq(services.isAddon, false), eq(services.bookableOnline, true), q.careType ? eq(services.careType, q.careType) : undefined)).groupBy(services.businessId),
    ]) : [[], []];
    const out = list.map((b) => {
      const distanceKm = point && b.lat != null && b.lng != null ? Math.round(haversineKm(point, { lat: b.lat, lng: b.lng }) * 10) / 10 : null;
      const mobile = ["mobile", "hybrid", "scooper"].includes(b.kind);
      const bz = zones.filter((z) => z.businessId === b.id);
      const comesToYou = mobile && (point || zip) ? (bz.length ? bz.some((z) => zoneContains({ id: z.id, name: z.name, weekdays: z.weekdays, zips: z.zips, center: z.centerLat != null && z.centerLng != null ? { lat: z.centerLat, lng: z.centerLng } : null, radiusKm: z.radiusKm }, { zip, point })) : distanceKm != null && distanceKm <= 25) : false;
      return {
        slug: b.slug, name: b.name, kind: b.kind, careTypes: b.careTypes, city: b.city, description: b.description.slice(0, 200), lat: b.lat, lng: b.lng,
        ratingAvg: b.ratingAvg, ratingCount: b.ratingCount, distanceKm, comesToYou, fromPrice: prices.find((p) => p.businessId === b.id)?.from ?? null,
      };
    }).filter((b) => !point || b.comesToYou || (b.distanceKm != null && b.distanceKm <= q.radiusKm));
    const bayes = (b: (typeof out)[number]) => ((b.ratingAvg ?? 0) * b.ratingCount + 4 * 3) / (b.ratingCount + 3); // pulls thin ratings toward 4.0
    out.sort((a, b) =>
      q.sort === "distance" ? (a.comesToYou ? 0 : a.distanceKm ?? 1e9) - (b.comesToYou ? 0 : b.distanceKm ?? 1e9)
      : q.sort === "rating" ? bayes(b) - bayes(a)
      : q.sort === "price" ? (a.fromPrice ?? 1e9) - (b.fromPrice ?? 1e9)
      : (bayes(b) - (b.comesToYou ? 0 : (b.distanceKm ?? 0) / 20)) - (bayes(a) - (a.comesToYou ? 0 : (a.distanceKm ?? 0) / 20)));
    return c.json({ where: point, results: out.slice(0, 60) });
  });
  r.get("/businesses/:slug/reviews", async (c) => {
    const q = query(c, z.object({ page: z.coerce.number().int().min(0).max(1000).default(0) }));
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, c.req.param("slug")) });
    if (!b) throw notFound("Business");
    const rows = await db.select({ id: reviews.id, rating: reviews.rating, body: reviews.body, reply: reviews.reply, createdAt: reviews.createdAt, name: users.name }).from(reviews).innerJoin(users, eq(users.id, reviews.userId))
      .where(eq(reviews.businessId, b.id)).orderBy(desc(reviews.createdAt)).limit(20).offset(q.page * 20);
    const dist = await db.select({ rating: reviews.rating, n: sql<number>`count(*)::int` }).from(reviews).where(eq(reviews.businessId, b.id)).groupBy(reviews.rating);
    return c.json({ avg: b.ratingAvg, count: b.ratingCount, histogram: [5, 4, 3, 2, 1].map((s) => ({ stars: s, n: dist.find((d) => d.rating === s)?.n ?? 0 })), reviews: rows.map((x) => ({ ...x, name: x.name ? `${x.name.split(" ")[0]} ${x.name.split(" ")[1]?.[0] ?? ""}`.trim() : "Customer" })) });
  });
  return r;
}

