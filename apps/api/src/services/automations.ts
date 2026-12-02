import { addDaysIso, zonedParts, industryOf } from "@furwell/core";
import { and, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointments, bookingDrafts, businesses, clientMemberships, clients, invoices, membershipPlans, payments, reviews, settingsOf, users } from "../db/schema.ts";
import { fill, once, sendToClient } from "./messaging.ts";
import { notifyStaff } from "./push.ts";
import { autopilotTick } from "./agent.ts";
import { checkDomain } from "./domains.ts";
import { siteDomains } from "../db/schema.ts";
import { runCrossSells, runInvoiceReminders, runRecovery, runWinBack } from "./growth-auto.ts";
import { runYardBilling } from "./yard-billing.ts";

const fmtWhen = (a: typeof appointments.$inferSelect, tz: string) =>
  a.startsAt ? a.startsAt.toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : new Date(`${a.checkIn}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/**
 * Every automated message, run on a timer (and on demand). Each one is keyed in sent_notifications,
 * so running twice never double-sends. Returns counts per automation.
 */
export async function runAutomations(deps: Deps, onlyBusinessId?: string) {
  const now = deps.now?.() ?? new Date();
  const list = onlyBusinessId
    ? await deps.db.select().from(businesses).where(eq(businesses.id, onlyBusinessId))
    : await deps.db.select().from(businesses).where(inArray(businesses.subscriptionStatus, ["trialing", "active", "past_due"]));
  const totals: Record<string, number> = { reminders: 0, reviews: 0, rebook: 0, vaccines: 0, recovery: 0, memberships: 0, waitlist: 0, meds: 0, dispatched: 0, qbo: 0, autopilot: 0, billing: 0, invoiceReminders: 0, winBack: 0, crossSells: 0 };
  for (const b of list) {
    const r = await runFor(deps, b, now);
    for (const k of Object.keys(totals)) totals[k]! += r[k] ?? 0;
  }
  return totals;
}

async function runFor(deps: Deps, b: Business, now: Date) {
  const s = settingsOf(b);
  const db = deps.db;
  const out: Record<string, number> = {};
  const today = zonedParts(now, b.timezone).date;
  const send = async (kind: string, key: string, c: typeof clients.$inferSelect, body: string, subject: string) => {
    if (await once(deps, b.id, `${kind}:${key}`, () => sendToClient(deps, b, c, body, { source: kind, subject }))) out[kind] = (out[kind] ?? 0) + 1;
  };

  // 1. Reminders before visits.
  if (s.reminderHours > 0) {
    const until = new Date(now.getTime() + s.reminderHours * 3_600_000);
    const rows = await db.select({ a: appointments, c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId)).where(and(
      eq(appointments.businessId, b.id), inArray(appointments.status, ["confirmed", "requested"]),
      sql`coalesce(${appointments.startsAt}, (${appointments.checkIn}::text || ' 09:00')::timestamp at time zone ${b.timezone}) between ${now.toISOString()}::timestamptz and ${until.toISOString()}::timestamptz`,
    ));
    for (const { a, c } of rows) {
      const ind = industryOf(b.industry);
      const what = ind.key !== "pets" ? `${(ind.careTypes[a.careType] ?? "").toLowerCase()} ${a.careType === "scoop" ? "visit" : "appointment"}`.trim() : a.careType === "scoop" ? "yard visit" : a.careType === "grooming" ? "grooming appointment" : a.careType;
      if (a.careType === "event" && a.parentId) continue;
      const msg = a.careType === "event" && b.industry === "baking"
        ? `Reminder from ${b.name}: your order ${a.ref} is ${a.fulfillment === "delivery" ? "out for delivery" : "ready for pickup"} ${fmtWhen(a, b.timezone)}. Reply here if you need to change it.`
        : a.careType === "event"
        ? `Reminder from ${b.name}: we're setting up for your event on ${a.checkIn}${a.address ? ` at ${a.address}` : ""}. Reply here if anything changed (time, place, access).`
        : a.careType === "rental"
        ? `Reminder from ${b.name}: we're delivering your rental on ${a.checkIn}${a.address ? ` to ${a.address}` : ""}. Please have the setup area clear. Reply here if anything changed.`
        : `Reminder from ${b.name}: your ${what} is ${fmtWhen(a, b.timezone)}. Reply here if you need to change it.`;
      await send("reminders", a.id, c, msg, `Reminder: ${b.name}`);
    }
  }

  // 2. Review requests the day after a completed visit (not for recurring yard visits: once per client per 90 days).
  if (s.reviewRequests) {
    const since = new Date(now.getTime() - 48 * 3_600_000);
    const done = await db.select({ a: appointments, c: clients }).from(appointments).innerJoin(clients, eq(clients.id, appointments.clientId)).where(and(
      eq(appointments.businessId, b.id), eq(appointments.status, "completed"),
      sql`coalesce(${appointments.completedAt}, ${appointments.updatedAt}) between ${since.toISOString()}::timestamptz and ${new Date(now.getTime() - 2 * 3_600_000).toISOString()}::timestamptz`,
      sql`not exists (select 1 from ${reviews} r where r.appointment_id = ${appointments.id})`,
    ));
    for (const { a, c } of done) {
      if (!c.userId && !c.email) continue;
      const key = a.careType === "scoop" ? `${c.id}:${today.slice(0, 7)}` : a.id;
      await send("reviews", key, c, `Thanks for choosing ${b.name}! Mind leaving a quick review? ${deps.config.webUrl}/b/${b.slug}/review/${a.id}`, `How did we do?`);
    }
  }

  // 3. Rebook nudges: last groom was ≥ N weeks ago and nothing is booked.
  if (s.rebookWeeks > 0) {
    const cutoff = new Date(now.getTime() - s.rebookWeeks * 7 * 86_400_000);
    const due = await db.execute<{ client_id: string; last_id: string }>(sql`
      select a.client_id, (array_agg(a.id order by a.starts_at desc))[1] as last_id
      from appointments a where a.business_id = ${b.id} and a.care_type = 'grooming' and a.status = 'completed'
      group by a.client_id
      having max(a.starts_at) < ${cutoff.toISOString()}::timestamptz and max(a.starts_at) > ${new Date(cutoff.getTime() - 60 * 86_400_000).toISOString()}::timestamptz
        and not exists (select 1 from appointments u where u.client_id = a.client_id and u.status in ('requested','confirmed') and u.starts_at > ${now.toISOString()}::timestamptz)`);
    for (const r of due.rows) {
      const c = await db.query.clients.findFirst({ where: eq(clients.id, r.client_id) });
      if (c) await send("rebook", r.last_id, c, fill(`Hi {firstName}, it's been ${s.rebookWeeks} weeks since the last groom. Ready for the next one? Book here: ${deps.config.webUrl}/b/${b.slug}`, c, b), `Time for a groom?`);
    }
  }

  // 4. Vaccine alerts for pets with a visit in the next 14 days.
  if (s.vaccineAlerts) {
    const horizon = addDaysIso(today, 14);
    const rows = await db.execute<{ pet_id: string; pet: string; client_id: string; vaccine: string; expires: string }>(sql`
      select distinct p.id pet_id, p.name pet, p.client_id, v->>'name' vaccine, v->>'expiresOn' expires
      from pets p cross join jsonb_array_elements(p.vaccines) v
      join appointment_items i on i.pet_id = p.id join appointments a on a.id = i.appointment_id
      where p.business_id = ${b.id} and a.status in ('requested','confirmed')
        and coalesce(a.starts_at::date, a.check_in) between ${today}::date and ${horizon}::date
        and (v->>'expiresOn') <= coalesce(a.check_out, a.starts_at::date, a.check_in)::text`);
    for (const r of rows.rows) {
      const c = await db.query.clients.findFirst({ where: eq(clients.id, r.client_id) });
      const word = r.expires < today ? "expired" : "expires";
      if (c) await send("vaccines", `${r.pet_id}:${r.vaccine}:${r.expires}`, c, `${b.name}: ${r.pet}'s ${r.vaccine} vaccine ${word} ${r.expires}, before the upcoming visit. Please send us an updated record.`, `${r.pet}'s vaccines`);
    }
  }

  // 5. Started-but-unfinished sign-ups and bookings: nudges at 1 hour and 24 hours.
  out.recovery = await runRecovery(deps, b, now);
  // Yard billing (per-visit, monthly, retries), unpaid invoice reminders, win-back, cross-sells.
  out.billing = await runYardBilling(deps, b, now, today).catch((e) => { console.error("[billing]", e); return 0; });
  out.invoiceReminders = await runInvoiceReminders(deps, b, today);
  // Event jobs: quote nudges and expiry, and the balance before each event.
  if (b.industry === "baking") {
    const bk = await import("./bakery.ts");
    out.pickupPlanOrders = await bk.runPickupPlans(deps, b, today);
    out.drops = await bk.runDrops(deps, b);
    out.salesCap = await bk.runSalesCap(deps, b);
  }
  if (b.careTypes.includes("event")) {
    out.quoteFollowUps = await (await import("./quotes.ts")).runQuoteFollowUps(deps, b, today);
    out.eventBalances = await (await import("./events.ts")).runEventBalances(deps, b, today);
  }
  out.winBack = await runWinBack(deps, b, now);
  out.crossSells = await runCrossSells(deps, b, now, today);

  // 7. Waitlist offers nobody answered move to the next person.
  out.waitlist = await (await import("./waitlist.ts")).expireOffers(deps, b);

  // 8. Missed medications: a dose more than an hour late, not logged → alert the team once.
  const nowMin = zonedParts(now, b.timezone).minutes;
  const meds = await db.execute<{ item_id: string; appt_id: string; slot: number; pet: string; name: string }>(sql`
    select ci.id item_id, a.id appt_id, t.slot, p.name pet, ci.name
    from appointments a join appointment_items ai on ai.appointment_id = a.id join pets p on p.id = ai.pet_id
    join care_items ci on ci.pet_id = p.id and ci.active and ci.kind = 'medication' cross join unnest(ci.times) as t(slot)
    where a.business_id = ${b.id} and a.status in ('confirmed','checked_in','in_progress','ready')
      and ((a.care_type = 'boarding' and a.check_in <= ${today}::date and a.check_out > ${today}::date) or (a.care_type = 'daycare' and a.check_in = ${today}::date))
      and t.slot + 60 < ${nowMin}
      and not exists (select 1 from care_logs l where l.care_item_id = ci.id and l.appointment_id = a.id and l.day = ${today}::date and l.slot = t.slot)`);
  for (const m of meds.rows) {
    if (await once(deps, b.id, `med:${m.item_id}:${m.appt_id}:${today}:${m.slot}`, () => notifyStaff(deps, b.id, "Medication overdue", `${m.pet}: ${m.name} was due at ${Math.floor(m.slot / 60)}:${String(m.slot % 60).padStart(2, "0")} and isn't logged.`))) out.meds = (out.meds ?? 0) + 1;
  }

  // 9. Auto-dispatch unassigned yard visits for the coming week.
  if (s.autoDispatch && b.careTypes.includes("scoop")) for (let i = 0; i < 7; i++) out.dispatched = (out.dispatched ?? 0) + (await (await import("./dispatch.ts")).dispatchYard(deps, b, addDaysIso(today, i)));

  // 10. QuickBooks: post yesterday's sales once.
  if (b.qbo && (b.qbo.syncedThrough ?? "") < addDaysIso(today, -1)) out.qbo = (await (await import("./qbo.ts")).syncQbo(deps, b)).days;
  // Own domains waiting on DNS: check each run until they go live.
  if (deps.domains) for (const d of await deps.db.select({ id: siteDomains.id }).from(siteDomains).where(and(eq(siteDomains.businessId, b.id), eq(siteDomains.status, "pending")))) await checkDomain(deps, d.id).catch(() => null);
  // AI autopilot (morning plan, inbox, reviews, weekly report), each at most once per window.
  out.autopilot = await autopilotTick(deps, b, now).catch((e) => { console.error("[autopilot]", e); return 0; });

  // 6. Membership renewals, with retries: day 0 → day 3 → day 7, then cancel. Each failure texts a pay-by-link invoice.
  const dueMembers = await db.select({ m: clientMemberships, p: membershipPlans, c: clients }).from(clientMemberships)
    .innerJoin(membershipPlans, eq(membershipPlans.id, clientMemberships.planId)).innerJoin(clients, eq(clients.id, clientMemberships.clientId))
    .where(and(eq(clientMemberships.businessId, b.id), sql`((${clientMemberships.status} = 'active' and ${clientMemberships.periodEnd} <= ${today}) or (${clientMemberships.status} = 'past_due' and ${clientMemberships.retryOn} <= ${today}))`));
  for (const { m, p, c } of dueMembers) {
    if (await chargeMembership(deps, b, c, p, m.id, m.periodEnd)) {
      await db.update(clientMemberships).set({ status: "active", periodEnd: addMonth(m.periodEnd), creditsLeft: p.includedPerMonth, failedAttempts: 0, retryOn: null, pastDueInvoiceId: null }).where(eq(clientMemberships.id, m.id));
      if (m.pastDueInvoiceId) await db.update(invoices).set({ status: "void" }).where(and(eq(invoices.id, m.pastDueInvoiceId), eq(invoices.status, "open")));
      out.memberships = (out.memberships ?? 0) + 1;
      continue;
    }
    const attempts = m.failedAttempts + 1;
    let invoiceId = m.pastDueInvoiceId;
    if (!invoiceId) {
      const { createInvoice } = await import("./checkout.ts");
      invoiceId = (await createInvoice(deps, b, { clientId: c.id, lines: [{ kind: "membership", refId: m.id, name: `${p.name} · ${m.periodEnd}`, qty: 1, unitPrice: p.monthlyPrice, amount: p.monthlyPrice, taxable: false }], note: "Membership renewal" })).invoice.id;
    }
    const inv = await db.query.invoices.findFirst({ where: eq(invoices.id, invoiceId) });
    const link = inv ? `${deps.config.webUrl}/i/${inv.token}` : "";
    if (attempts >= 3) {
      await db.update(clientMemberships).set({ status: "cancelled", failedAttempts: attempts, retryOn: null }).where(eq(clientMemberships.id, m.id));
      await send("memberships", `${m.id}:${m.periodEnd}:cancelled`, c, `${b.name}: we couldn't renew your ${p.name} membership after 3 tries, so it's paused. You can restart it any time${link ? `, or pay here to catch up: ${link}` : ""}.`, "Membership paused");
    } else {
      await db.update(clientMemberships).set({ status: "past_due", failedAttempts: attempts, retryOn: addDaysIso(today, attempts === 1 ? 3 : 4), pastDueInvoiceId: invoiceId }).where(eq(clientMemberships.id, m.id));
      await send("memberships", `${m.id}:${m.periodEnd}:failed${attempts}`, c, `${b.name}: your card was declined for your ${p.name} membership. We'll try again in ${attempts === 1 ? 3 : 4} days, or pay now here: ${link}`, "Membership payment failed");
    }
  }
  return out;
}

export const addMonth = (d: string) => {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
};

/** Charges one month of a membership to the client's saved card. Idempotent per period. */
export async function chargeMembership(deps: Deps, b: Business, c: typeof clients.$inferSelect, p: typeof membershipPlans.$inferSelect, membershipId: string, period: string) {
  if (!c.stripeCustomerId || !b.stripeAccountId) return false;
  const existing = await deps.db.query.payments.findFirst({ where: and(eq(payments.businessId, b.id), eq(payments.kind, "membership"), sql`${payments.stripeId} like ${`%#${membershipId}:${period}`}`) });
  if (existing) return true;
  const r = await deps.payments.chargeSaved({ customerId: c.stripeCustomerId, amount: p.monthlyPrice, destination: b.stripeAccountId, applicationFee: await (await import("./usage.ts")).planCardFee(deps, b, p.monthlyPrice), description: `${b.name} · ${p.name}`, metadata: { businessId: b.id, membershipId, period } });
  if (r.status !== "succeeded") return false;
  await deps.db.insert(payments).values({ businessId: b.id, kind: "membership", amount: p.monthlyPrice, stripeId: `${r.id}#${membershipId}:${period}`, status: "succeeded", method: "card_on_file" });
  return true;
}

/** Starts the in-process scheduler. One replica is assumed; the sent-notification keys keep it safe if there are more. */
export function startScheduler(deps: Deps, everyMin = Number(process.env.AUTOMATIONS_EVERY_MIN ?? 10)) {
  if (!everyMin) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { const r = await runAutomations(deps); if (Object.values(r).some(Boolean)) console.log("[automations]", JSON.stringify(r)); }
    catch (e) { console.error("[automations] failed", e); }
    finally { running = false; }
  };
  const t = setInterval(tick, everyMin * 60_000);
  setTimeout(tick, 30_000);
  return () => clearInterval(t);
}

