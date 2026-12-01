import { addDaysIso } from "@furwell/core";
import { and, eq, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointments, clients, invoices, recurringPlans, services, type InvoiceLine } from "../db/schema.ts";
import { appointmentLines, collect, createInvoice } from "./checkout.ts";
import { once, sendToClient } from "./messaging.ts";
import { notifyStaff } from "./push.ts";

type Invoice = typeof invoices.$inferSelect;

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
/** Retries after a declined card: 3 days, then 4 more (day 7). The third failure stops and flags the client. */
const RETRY_GAPS = [3, 4];
export const MAX_ATTEMPTS = RETRY_GAPS.length + 1;

/** "2026-11" for the month before `today`. */
export const prevMonth = (today: string) => {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/** An invoice already covering this visit (open or paid), so it's never billed twice. */
async function billed(deps: Deps, businessId: string, apptId: string) {
  const [r] = await deps.db.select({ id: invoices.id }).from(invoices).where(and(
    eq(invoices.businessId, businessId), sql`${invoices.status} <> 'void'`,
    sql`(${invoices.appointmentId} = ${apptId} or ${apptId}::uuid = any(${invoices.appointmentIds}))`,
  )).limit(1);
  return !!r;
}

/**
 * Charges an auto-billed invoice to the card on file. Paid → receipt. Declined or no card → the client gets a
 * pay-by-link text/email, and it's retried 3 and 7 days later; the third failure flags the client and tells the team.
 */
export async function attemptAutopay(deps: Deps, b: Business, inv: Invoice, today: string) {
  const c = inv.clientId ? await deps.db.query.clients.findFirst({ where: eq(clients.id, inv.clientId) }) : null;
  if (!c || inv.status !== "open") return "skipped" as const;
  const link = `${deps.config.webUrl}/i/${inv.token}`;
  const what = inv.appointmentIds.length > 1 ? `${inv.appointmentIds.length} yard visits` : "your yard visit";
  try {
    if (!b.stripeAccountId || !c.stripeCustomerId) throw new Error("no_card");
    const res = await collect(deps, b, inv, "card_on_file");
    if (res.status === "paid") {
      await once(deps, b.id, `receipt:${inv.id}`, () => sendToClient(deps, b, c, `${b.name}: charged ${money(inv.total)} to your card for ${what}. Receipt: ${link}`, { source: "billing", subject: `Receipt from ${b.name}` }));
      if (c.tags.includes("payment_failed")) await deps.db.update(clients).set({ tags: c.tags.filter((t) => t !== "payment_failed") }).where(eq(clients.id, c.id));
      return "paid" as const;
    }
  } catch {
    /* declined or no card: handled below */
  }
  const attempts = inv.attempts + 1;
  const last = attempts >= MAX_ATTEMPTS;
  await deps.db.update(invoices).set({ attempts, retryOn: last ? null : addDaysIso(today, RETRY_GAPS[attempts - 1]!) }).where(eq(invoices.id, inv.id));
  const noCard = !c.stripeCustomerId;
  const why = noCard ? "We don't have a card on file" : "Your card was declined";
  await once(deps, b.id, `autopay:${inv.id}:${attempts}`, () => sendToClient(deps, b, c,
    last
      ? `${b.name}: we still couldn't charge ${money(inv.total)} for ${what}. Please pay here so service keeps going: ${link}`
      : `${b.name}: ${why} for ${what} (${money(inv.total)}). Pay here, or update your card and we'll try again in ${RETRY_GAPS[attempts - 1]} days: ${link}`,
    { source: "billing", subject: last ? "Payment needed" : "Payment didn't go through" }));
  if (last) {
    if (!c.tags.includes("payment_failed")) await deps.db.update(clients).set({ tags: [...c.tags, "payment_failed"] }).where(eq(clients.id, c.id));
    await notifyStaff(deps, b.id, "Payment failed 3 times", `${c.firstName} ${c.lastName}`.trim() + ` owes ${money(inv.total)} (invoice #${inv.number}).`, { data: { clientId: c.id, kind: "billing" } }).catch(() => 0);
  }
  return "failed" as const;
}

/** Bills one completed yard visit on a per-visit plan. Returns the invoice, or null when it's already billed or not per-visit. */
export async function billVisit(deps: Deps, b: Business, a: typeof appointments.$inferSelect, today: string) {
  // No Stripe yet: nothing can be charged, so visits stay for staff to check out.
  if (!b.stripeAccountId || a.careType !== "scoop" || !a.planId || a.status !== "completed" || a.paymentStatus === "paid") return null;
  const plan = await deps.db.query.recurringPlans.findFirst({ where: eq(recurringPlans.id, a.planId) });
  if (!plan || plan.billing !== "per_visit") return null;
  if (await billed(deps, b.id, a.id)) return null;
  const lines = await appointmentLines(deps, b, a.id, []);
  if (!lines.length || lines.every((l) => l.amount === 0)) return null;
  const { invoice } = await createInvoice(deps, b, { clientId: a.clientId, appointmentId: a.id, lines, note: `Yard visit ${a.checkIn ?? ""}`.trim(), dueDate: today, alreadyPaid: a.amountPaid });
  const [inv] = await deps.db.update(invoices).set({ autopay: true, appointmentIds: [a.id] }).where(eq(invoices.id, invoice.id)).returning();
  await attemptAutopay(deps, b, inv!, today);
  return inv!;
}

/** One invoice per monthly plan for last month's completed visits that aren't billed yet. Runs once per plan per month. */
async function billMonth(deps: Deps, b: Business, today: string) {
  const month = prevMonth(today);
  const plans = await deps.db.select().from(recurringPlans).where(and(eq(recurringPlans.businessId, b.id), eq(recurringPlans.billing, "monthly")));
  let n = 0;
  for (const plan of plans) {
    const visits = await deps.db.select().from(appointments).where(and(
      eq(appointments.planId, plan.id), eq(appointments.status, "completed"), sql`${appointments.paymentStatus} <> 'paid'`,
      sql`to_char(${appointments.checkIn}, 'YYYY-MM') = ${month}`,
    )).orderBy(appointments.checkIn);
    const todo: (typeof appointments.$inferSelect)[] = [];
    for (const v of visits) if (!(await billed(deps, b.id, v.id))) todo.push(v);
    if (!todo.length) continue;
    await once(deps, b.id, `yardbill:${plan.id}:${month}`, async () => {
      const svc = await deps.db.query.services.findFirst({ where: eq(services.id, plan.serviceId) });
      const lines: InvoiceLine[] = todo.map((v) => ({ kind: "service", refId: plan.serviceId, name: `${svc?.name ?? "Yard visit"} · ${v.checkIn}`, qty: 1, unitPrice: v.subtotal, amount: v.subtotal, taxable: false, staffId: v.staffId }));
      const { invoice } = await createInvoice(deps, b, { clientId: plan.clientId, lines, note: `Yard service for ${month}`, dueDate: today, alreadyPaid: todo.reduce((t, v) => t + v.amountPaid, 0) });
      const [inv] = await deps.db.update(invoices).set({ autopay: true, appointmentIds: todo.map((v) => v.id) }).where(eq(invoices.id, invoice.id)).returning();
      await attemptAutopay(deps, b, inv!, today);
      n++;
    });
  }
  return n;
}

/** The billing pass in each automations run: per-visit catch-up (last 3 days), monthly invoices, and due retries. */
export async function runYardBilling(deps: Deps, b: Business, now: Date, today: string) {
  if (!b.careTypes.includes("scoop") || !b.stripeAccountId) return 0;
  let n = 0;
  const recent = await deps.db.select({ a: appointments }).from(appointments).innerJoin(recurringPlans, eq(recurringPlans.id, appointments.planId)).where(and(
    eq(appointments.businessId, b.id), eq(appointments.status, "completed"), eq(recurringPlans.billing, "per_visit"),
    sql`${appointments.paymentStatus} <> 'paid'`, sql`${appointments.completedAt} >= ${new Date(now.getTime() - 3 * 86_400_000).toISOString()}::timestamptz`,
  ));
  for (const { a } of recent) if (await billVisit(deps, b, a, today)) n++;
  n += await billMonth(deps, b, today);
  const retries = await deps.db.select().from(invoices).where(and(eq(invoices.businessId, b.id), eq(invoices.autopay, true), eq(invoices.status, "open"), sql`${invoices.retryOn} <= ${today}::date`));
  for (const inv of retries) if ((await attemptAutopay(deps, b, inv, today)) === "paid") n++;
  return n;
}

/** After a client saves a new card: retry their open auto-billed invoices right away. */
export async function retryClientAutopay(deps: Deps, b: Business, clientId: string, today: string) {
  const open = await deps.db.select().from(invoices).where(and(eq(invoices.businessId, b.id), eq(invoices.clientId, clientId), eq(invoices.autopay, true), eq(invoices.status, "open")));
  let paid = 0;
  for (const inv of open) if ((await attemptAutopay(deps, b, { ...inv, attempts: Math.min(inv.attempts, MAX_ATTEMPTS - 2) }, today)) === "paid") paid++;
  return paid;
}

