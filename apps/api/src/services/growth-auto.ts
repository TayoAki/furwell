import { consume, entitled } from "./usage.ts";
import { segments } from "./messaging.ts";
import { addDaysIso } from "@furwell/core";
import { and, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import {
  appointmentItems, appointments, bookingDrafts, clients, CROSS_SELL_RULES, invoices, leads, messages, recurringPlans, sentNotifications, services, settingsOf, users,
  type CrossSellRule,
} from "../db/schema.ts";
import { normalizePhone, once, sendToClient } from "./messaging.ts";
import { notifyStaff } from "./push.ts";

type Lead = typeof leads.$inferSelect;
type Client = typeof clients.$inferSelect;
const money = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
/** Services are priced per pet size; offers quote the smallest. */
const fromPrice = (p: Record<string, number>) => Math.min(...Object.values(p).filter((v) => typeof v === "number"));

/** Where a customer manages their account (visits, plan, card, invoices). */
export const portalUrl = (deps: Deps, b: Pick<Business, "slug">) => `${deps.config.webUrl}/account/${b.slug}`;
/** The business's sign-up/booking page: the yard wizard for scoopers, the booking page otherwise. */
export const startUrl = (deps: Deps, b: Pick<Business, "slug" | "careTypes">) => `${deps.config.webUrl}/${b.careTypes.includes("scoop") ? `s/${b.slug}/start` : `b/${b.slug}`}`;

/* -------------------------------- speed to lead -------------------------------- */

/**
 * The moment a lead comes in: a text (or email) back to them with the sign-up link, and a text + push to the owner.
 * Logged in the inbox against the lead. Off when the business turns off leadAutoReply.
 */
export async function replyToLead(deps: Deps, b: Business, lead: Lead) {
  if (!settingsOf(b).leadAutoReply || !entitled(deps, b, "growthAutomations")) return { replied: null, alerted: false };
  const base = deps.notify.live ?? { sms: true, email: true };
  const live = { ...base, sms: base.sms || (!!b.twilioNumber && !!base.smsAccount) };
  const first = lead.name.split(" ")[0] || "there";
  const outside = /outside current area/i.test(lead.interest);
  const quoteRequest = /^Quote request/i.test(lead.interest);
  const body = quoteRequest
    ? `Hi ${first}, thanks for your request, ${b.name} here! We've got your details and photos and will send your quote soon.${b.phone ? ` Questions? Call ${b.phone}.` : " Reply here with anything else we should know."}`
    : outside
    ? `Hi ${first}, thanks for reaching out to ${b.name}! We're not in your area yet, but we've saved your details and will text you as soon as we are.${b.phone ? ` Questions? Call ${b.phone}.` : ""}`
    : `Hi ${first}, thanks for reaching out to ${b.name}! You can get set up in about 2 minutes here: ${startUrl(deps, b)}${b.phone ? ` Or call us at ${b.phone}.` : " Reply here with any questions."}`;
  const phone = normalizePhone(lead.phone);
  let channel: "sms" | "email" | null = null;
  try {
    if (phone && live.sms && (await consume(deps, b, "sms", segments(body)))) { await deps.notify.sms(phone, body, b.twilioNumber ?? undefined); channel = "sms"; }
    else if (lead.email && live.email) { await deps.notify.email(lead.email, `Thanks for contacting ${b.name}`, body); channel = "email"; }
  } catch { channel = null; }
  await deps.db.insert(messages).values({ businessId: b.id, leadId: lead.id, direction: "out", channel: channel ?? (phone ? "sms" : "email"), address: phone ?? lead.email, body, status: channel ? "sent" : "logged", source: "lead_reply", readAt: new Date() });
  if (channel) await deps.db.update(leads).set({ status: "contacted" }).where(and(eq(leads.id, lead.id), eq(leads.status, "new")));
  const who = `${lead.name}${phone ? ` ${phone}` : lead.email ? ` ${lead.email}` : ""}`;
  const alert = `New lead for ${b.name}: ${who}. ${lead.interest || ""}`.trim();
  await notifyStaff(deps, b.id, "New lead", alert.slice(0, 180), { data: { leadId: lead.id, kind: "lead" } }).catch(() => 0);
  const owner = normalizePhone(b.forwardTo ?? b.phone);
  if (owner && live.sms && (await consume(deps, b, "sms", 1))) await deps.notify.sms(owner, `${alert} Call them back fast: leads go cold in minutes.`.slice(0, 320), b.twilioNumber ?? undefined).catch(() => null);
  return { replied: channel, alerted: true };
}

/* ------------------------------ follow-ups (drafts) ------------------------------ */

/** Started sign-ups / bookings: a nudge after 1 hour and another after 24 hours, then stop. */
export async function runRecovery(deps: Deps, b: Business, now: Date) {
  if (!settingsOf(b).abandonedRecovery) return 0;
  const h = (n: number) => new Date(now.getTime() - n * 3_600_000);
  const drafts = await deps.db.select({ d: bookingDrafts, u: users }).from(bookingDrafts).innerJoin(users, eq(users.id, bookingDrafts.userId)).where(and(
    eq(bookingDrafts.businessId, b.id), isNull(bookingDrafts.bookedAt), gte(bookingDrafts.updatedAt, h(72)),
    or(and(eq(bookingDrafts.nudges, 0), lt(bookingDrafts.updatedAt, h(1))), and(eq(bookingDrafts.nudges, 1), lt(bookingDrafts.updatedAt, h(24)))),
  ));
  let n = 0;
  for (const { d, u } of drafts) {
    const [claimed] = await deps.db.update(bookingDrafts).set({ nudges: d.nudges + 1, nudgedAt: now }).where(and(eq(bookingDrafts.id, d.id), eq(bookingDrafts.nudges, d.nudges))).returning({ id: bookingDrafts.id });
    if (!claimed) continue;
    const link = `${deps.config.webUrl}${d.resumePath ?? `/b/${b.slug}`}`;
    const text = d.nudges === 0
      ? `You were ${d.summary ? `setting up ${d.summary}` : "getting set up"} with ${b.name}. Pick up where you left off: ${link}`
      : `Still want ${d.summary || "to get set up"} with ${b.name}? It takes about 2 minutes: ${link}${b.phone ? `. Questions? Call ${b.phone}.` : ""}`;
    await deps.notify.email(u.email, d.nudges === 0 ? `Finish signing up with ${b.name}?` : `Still interested, ${b.name}?`, text);
    n++;
  }
  return n;
}

/* ---------------------------------- win-back ---------------------------------- */

/** Yard clients who paused or cancelled 30 and 60 days ago (and have no active plan) get a come-back message. */
export async function runWinBack(deps: Deps, b: Business, now: Date) {
  if (!settingsOf(b).winBack || !b.careTypes.includes("scoop") || !entitled(deps, b, "growthAutomations")) return 0;
  let n = 0;
  for (const days of [30, 60]) {
    const from = new Date(now.getTime() - (days + 3) * 86_400_000);
    const to = new Date(now.getTime() - days * 86_400_000);
    const rows = await deps.db.select({ p: recurringPlans, c: clients }).from(recurringPlans).innerJoin(clients, eq(clients.id, recurringPlans.clientId)).where(and(
      eq(recurringPlans.businessId, b.id), inArray(recurringPlans.status, ["paused", "cancelled"]),
      gte(recurringPlans.statusChangedAt, from), lte(recurringPlans.statusChangedAt, to),
      sql`not exists (select 1 from recurring_plans o where o.client_id = ${recurringPlans.clientId} and o.status = 'active')`,
    ));
    for (const { p, c } of rows) {
      const text = p.status === "paused"
        ? `Hi ${c.firstName}, ${b.name} here. Your yard service has been paused for ${days === 30 ? "a month" : "two months"}. Want us back? Resume in one tap: ${portalUrl(deps, b)}`
        : `Hi ${c.firstName}, ${b.name} here. We'd love to take the yard off your plate again. Restart anytime at ${money(p.pricePerVisit)} a visit: ${startUrl(deps, b)}`;
      if (await once(deps, b.id, `winback:${p.id}:${days}`, () => sendToClient(deps, b, c, text, { source: "win_back", subject: `We miss you at ${b.name}` }))) n++;
    }
  }
  return n;
}

/* ---------------------------------- invoices ---------------------------------- */

/** Open invoices (not auto-billed ones, which retry on their own) get reminders 3, 7 and 14 days after they're due. */
export async function runInvoiceReminders(deps: Deps, b: Business, today: string) {
  if (!settingsOf(b).invoiceReminders) return 0;
  const rows = await deps.db.select({ i: invoices, c: clients }).from(invoices).innerJoin(clients, eq(clients.id, invoices.clientId)).where(and(
    eq(invoices.businessId, b.id), eq(invoices.status, "open"), eq(invoices.autopay, false), sql`${invoices.total} > ${invoices.paid}`,
    sql`coalesce(${invoices.dueDate}, ${invoices.createdAt}::date) <= ${addDaysIso(today, -3)}::date`,
    sql`coalesce(${invoices.dueDate}, ${invoices.createdAt}::date) >= ${addDaysIso(today, -30)}::date`,
  ));
  let n = 0;
  for (const { i, c } of rows) {
    const due = i.dueDate ?? i.createdAt.toISOString().slice(0, 10);
    const late = Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
    const stage = [14, 7, 3].find((d) => late >= d)!;
    const text = `${b.name}: a friendly reminder that invoice #${i.number} for ${money(i.total - i.paid)} is ${late} days past due. Pay here: ${deps.config.webUrl}/i/${i.token}`;
    if (await once(deps, b.id, `invoice-reminder:${i.id}:${stage}`, () => sendToClient(deps, b, c, text, { source: "invoice_reminder", subject: `Invoice #${i.number} is past due` }))) n++;
  }
  return n;
}

/* --------------------------------- cross-sells --------------------------------- */

export const CROSS_SELL_INFO: Record<CrossSellRule, { title: string; when: string; careType: "scoop" | "grooming" | "boarding"; suggest: RegExp; offer: "addon" | "daycare" | "grooming" }> = {
  scoop_addon: { title: "Yard add-on for scooping clients", when: "After a yard visit, once every 90 days, to clients who haven't had the add-on.", careType: "scoop", suggest: /deodor|sanitiz|odor|enzyme/i, offer: "addon" },
  groom_to_daycare: { title: "Daycare for grooming clients", when: "Two days after a groom, once, to clients who've never booked daycare.", careType: "grooming", suggest: /daycare|day care/i, offer: "daycare" },
  boarding_groom: { title: "A groom before boarding pickup", when: "The day before a boarding check-out, once per stay.", careType: "boarding", suggest: /bath|groom/i, offer: "grooming" },
};

/** Which rules can run for this business, and the service each one offers (picked or a sensible default). */
export async function crossSellRules(deps: Deps, b: Business) {
  const s = settingsOf(b).crossSells ?? {};
  const svcs = await deps.db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.active, true)));
  return CROSS_SELL_RULES.map((rule) => {
    const info = CROSS_SELL_INFO[rule];
    const cfg = s[rule];
    const fits = svcs.filter((x) => (info.offer === "addon" ? x.careType === "scoop" && (x.isAddon || !x.frequency) : x.careType === info.offer));
    const svc = (cfg?.serviceId && svcs.find((x) => x.id === cfg.serviceId)) || fits.find((x) => info.suggest.test(x.name)) || null;
    const available = b.careTypes.includes(info.careType) && fits.length > 0;
    return { rule, ...info, suggest: undefined, enabled: !!cfg?.enabled && available && !!svc, available, service: svc ? { id: svc.id, name: svc.name, price: fromPrice(svc.price) } : null, options: fits.map((x) => ({ id: x.id, name: x.name, price: fromPrice(x.price) })) };
  });
}

/** Marketing goes by text only to clients who opted in; others get it by email (or not at all). */
async function offer(deps: Deps, b: Business, c: Client, key: string, text: string) {
  if (!c.marketingOptIn && !c.email) return false;
  return once(deps, b.id, key, () => sendToClient(deps, b, c, `${text} Reply STOP to opt out.`, { source: "cross_sell", subject: `Something for your pet from ${b.name}`, prefer: c.marketingOptIn ? undefined : "email" }));
}

export async function runCrossSells(deps: Deps, b: Business, now: Date, today: string) {
  if (!entitled(deps, b, "growthAutomations")) return 0;
  const rules = (await crossSellRules(deps, b)).filter((r) => r.enabled);
  let n = 0;
  const book = (svcId: string) => `${deps.config.webUrl}/b/${b.slug}?service=${svcId}`;
  for (const r of rules) {
    const svc = r.service!;
    if (r.rule === "scoop_addon") {
      const quarter = `${today.slice(0, 4)}q${Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1}`;
      const rows = await deps.db.selectDistinctOn([appointments.clientId], { c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId)).where(and(
        eq(appointments.businessId, b.id), eq(appointments.careType, "scoop"), eq(appointments.status, "completed"),
        gte(appointments.completedAt, new Date(now.getTime() - 3 * 86_400_000)),
        sql`not exists (select 1 from appointment_items i join appointments x on x.id = i.appointment_id where x.client_id = ${appointments.clientId} and i.service_id = ${svc.id} and x.created_at > now() - interval '90 days')`,
      ));
      for (const { c } of rows) if (await offer(deps, b, c, `xsell:${r.rule}:${c.id}:${quarter}`, `${b.name}: ${c.firstName}, want your yard smelling fresh too? Add ${svc.name} for ${money(svc.price)} to your next visit in one tap: ${portalUrl(deps, b)}?addon=${svc.id}`)) n++;
    }
    if (r.rule === "groom_to_daycare") {
      const rows = await deps.db.selectDistinctOn([appointments.clientId], { c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId)).where(and(
        eq(appointments.businessId, b.id), eq(appointments.careType, "grooming"), eq(appointments.status, "completed"),
        lt(appointments.startsAt, new Date(now.getTime() - 2 * 86_400_000)), gte(appointments.startsAt, new Date(now.getTime() - 5 * 86_400_000)),
        sql`not exists (select 1 from appointments x where x.client_id = ${appointments.clientId} and x.care_type = 'daycare')`,
      ));
      for (const { c } of rows) if (await offer(deps, b, c, `xsell:${r.rule}:${c.id}`, `${b.name}: ${c.firstName}, did you know we do daycare too? ${svc.name} is ${money(svc.price)}. Book a day: ${book(svc.id)}`)) n++;
    }
    if (r.rule === "boarding_groom") {
      const rows = await deps.db.select({ a: appointments, c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId)).where(and(
        eq(appointments.businessId, b.id), eq(appointments.careType, "boarding"), inArray(appointments.status, ["confirmed", "checked_in", "in_progress"]),
        eq(appointments.checkOut, addDaysIso(today, 1)),
        sql`not exists (select 1 from appointments x where x.client_id = ${appointments.clientId} and x.care_type = 'grooming' and x.status <> 'cancelled' and x.starts_at::date between ${today}::date and ${addDaysIso(today, 1)}::date)`,
      ));
      for (const { a, c } of rows) if (await offer(deps, b, c, `xsell:${r.rule}:${c.id}:${a.id}`, `${b.name}: ${c.firstName}, want your pet fresh for pickup tomorrow? Add ${svc.name} (${money(svc.price)}) before check-out: ${book(svc.id)}`)) n++;
    }
  }
  return n;
}

/** Offers sent per rule and how many turned into a booking of the offered service within 30 days. */
export async function crossSellReport(deps: Deps, b: Business, days = 90) {
  const rules = await crossSellRules(deps, b);
  const since = new Date((deps.now?.() ?? new Date()).getTime() - days * 86_400_000);
  const out = [];
  for (const r of rules) {
    const sent = await deps.db.select({ key: sentNotifications.key, at: sentNotifications.createdAt }).from(sentNotifications)
      .where(and(eq(sentNotifications.businessId, b.id), sql`${sentNotifications.key} like ${`xsell:${r.rule}:%`}`, gte(sentNotifications.createdAt, since)));
    let booked = 0;
    let revenue = 0;
    for (const s of sent) {
      const clientId = s.key.split(":")[2];
      if (!clientId || !r.service) continue;
      const [hit] = await deps.db.select({ amount: appointmentItems.amount }).from(appointmentItems).innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId)).where(and(
        eq(appointments.clientId, clientId), eq(appointmentItems.serviceId, r.service.id), ne(appointments.status, "cancelled"),
        gte(appointments.createdAt, s.at), lte(appointments.createdAt, new Date(s.at.getTime() + 30 * 86_400_000)),
      )).limit(1);
      const [won] = hit ? [] : await deps.db.select({ key: sentNotifications.key }).from(sentNotifications).where(and(
        eq(sentNotifications.businessId, b.id), sql`${sentNotifications.key} like ${`xsell-won:${r.rule}:${clientId}:%`}`, gte(sentNotifications.createdAt, s.at),
      )).limit(1);
      if (hit) { booked++; revenue += hit.amount; } else if (won) { booked++; revenue += r.service.price; }
    }
    out.push({ rule: r.rule, title: r.title, enabled: r.enabled, sent: sent.length, booked, revenue });
  }
  return out;
}
