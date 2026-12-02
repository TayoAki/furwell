import { zonedParts } from "@furwell/core";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import {
  appointmentItems, appointments, clientMemberships, clientPackages, clients, invoices, membershipPlans, payments, products, settingsOf, type InvoiceLine,
} from "../db/schema.ts";
import { newToken } from "../lib/crypto.ts";
import { checkPromo, claimPromo, drawGiftCard, findGiftCard } from "./promos.ts";
import { HttpError, notFound } from "../lib/http.ts";

type Invoice = typeof invoices.$inferSelect;
type Client = typeof clients.$inferSelect;
export type PayMethod = "card_on_file" | "cash" | "check" | "card_link" | "terminal" | "gift_card" | "venmo" | "zelle" | "cash_app" | "paypal" | "other";

const addMonthIso = (d: string) => { const [y, m, day] = d.split("-").map(Number) as [number, number, number]; const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10); };
const todayOf = (deps: Deps, b: Business) => zonedParts(deps.now?.() ?? new Date(), b.timezone).date;

async function nextNumber(deps: Deps, businessId: string) {
  const [r] = await deps.db.select({ n: sql<number>`coalesce(max(${invoices.number}), 1000)::int` }).from(invoices).where(eq(invoices.businessId, businessId));
  return (r?.n ?? 1000) + 1;
}

/** Applies membership discounts/included services and package credits, then tax. Mutates nothing in the DB. */
export async function price(deps: Deps, b: Business, clientId: string | null, base: InvoiceLine[], opts: { usePackage?: boolean; discount?: number; tip?: number; promoCode?: string }) {
  const s = settingsOf(b);
  const today = todayOf(deps, b);
  const lines = base.map((l) => ({ ...l }));
  const usedCredits: { clientPackageId: string; serviceId: string }[] = [];
  let membershipCredit: { id: string } | null = null;
  let memberDiscount = 0;
  if (clientId) {
    const [mem] = await deps.db.select({ m: clientMemberships, p: membershipPlans }).from(clientMemberships).innerJoin(membershipPlans, eq(membershipPlans.id, clientMemberships.planId))
      .where(and(eq(clientMemberships.clientId, clientId), eq(clientMemberships.status, "active"), gte(clientMemberships.periodEnd, today))).limit(1);
    if (mem) {
      for (const l of lines) {
        if (l.kind === "service" && mem.p.includedServiceId && l.refId === mem.p.includedServiceId && mem.m.creditsLeft > 0 && !membershipCredit) {
          l.amount = 0; l.name += " (membership)"; membershipCredit = { id: mem.m.id };
        }
      }
      memberDiscount = Math.round(lines.filter((l) => l.kind === "service" || l.kind === "product").reduce((t, l) => t + l.amount, 0) * mem.p.discountPct / 100);
    }
    if (opts.usePackage) {
      const pkgs = await deps.db.select().from(clientPackages).where(and(eq(clientPackages.clientId, clientId), gte(clientPackages.expiresOn, today))).orderBy(clientPackages.expiresOn);
      for (const l of lines) {
        if (l.kind !== "service" || !l.refId || l.amount === 0) continue;
        const pkg = pkgs.find((p) => (p.credits[l.refId!] ?? 0) - usedCredits.filter((u) => u.clientPackageId === p.id && u.serviceId === l.refId).length > 0);
        if (pkg) { usedCredits.push({ clientPackageId: pkg.id, serviceId: l.refId }); l.amount = 0; l.packageCredit = true; l.name += " (package)"; }
      }
    }
  }
  const subtotal = lines.reduce((t, l) => t + l.amount, 0);
  const promo = opts.promoCode ? await checkPromo(deps, b, opts.promoCode, null, lines.filter((l) => l.kind === "service" || l.kind === "product").map((l) => ({ serviceId: l.refId, amount: l.amount }))) : null;
  const discount = Math.min(subtotal, (opts.discount ?? 0) + memberDiscount + (promo?.discount ?? 0));
  const taxableBase = lines.filter((l) => l.taxable).reduce((t, l) => t + l.amount, 0);
  const taxShare = subtotal ? taxableBase - Math.round(discount * (taxableBase / subtotal)) : 0;
  const tax = Math.max(0, Math.round(taxShare * s.taxPct / 100));
  const tip = Math.max(0, opts.tip ?? 0);
  return { lines, subtotal, discount, tax, tip, total: subtotal - discount + tax + tip, usedCredits, membershipCredit, memberDiscount, promo: promo ? { id: promo.promo.id, code: promo.promo.code, discount: promo.discount } : null };
}

/** Builds the bill for a visit: its services plus any retail items. */
export async function appointmentLines(deps: Deps, b: Business, apptId: string, extra: { productId: string; qty: number }[]) {
  const items = await deps.db.select().from(appointmentItems).where(eq(appointmentItems.appointmentId, apptId));
  const a = await deps.db.query.appointments.findFirst({ where: eq(appointments.id, apptId) });
  const lines: InvoiceLine[] = items.map((i) => ({ kind: "service", refId: i.serviceId, name: i.name, qty: i.quantity, unitPrice: i.unitPrice, amount: i.amount, taxable: false, staffId: a?.staffId ?? null }));
  if (extra.length) {
    const rows = await deps.db.select().from(products).where(and(eq(products.businessId, b.id), inArray(products.id, extra.map((e) => e.productId))));
    for (const e of extra) {
      const p = rows.find((r) => r.id === e.productId);
      if (!p || !p.active) throw new HttpError(400, "One of those products isn't available.", "bad_product");
      lines.push({ kind: "product", refId: p.id, name: p.name, qty: e.qty, unitPrice: p.price, amount: p.price * e.qty, taxable: p.taxable, staffId: a?.staffId ?? null });
    }
  }
  return lines;
}

/** Records money in. Updates the invoice (and its visit), stock, package credits and membership credits once it's fully paid. */
async function settle(deps: Deps, b: Business, inv: Invoice, amount: number, method: string, stripeId: string | null, extra?: { usedCredits?: { clientPackageId: string; serviceId: string }[]; membershipCredit?: { id: string } | null }) {
  return deps.db.transaction(async (tx) => {
    if (stripeId) {
      const dup = await tx.query.payments.findFirst({ where: eq(payments.stripeId, stripeId) });
      if (dup) return (await tx.query.invoices.findFirst({ where: eq(invoices.id, inv.id) }))!;
    }
    const charge = amount - Math.min(amount, inv.tip);
    if (charge > 0) await tx.insert(payments).values({ businessId: b.id, appointmentId: inv.appointmentId, invoiceId: inv.id, kind: "charge", amount: charge, stripeId, status: "succeeded", method });
    if (inv.tip > 0 && amount >= inv.tip) await tx.insert(payments).values({ businessId: b.id, appointmentId: inv.appointmentId, invoiceId: inv.id, kind: "tip", amount: inv.tip, stripeId: stripeId ? `${stripeId}#tip` : null, status: "succeeded", method, staffId: inv.tipStaffId });
    const paid = inv.paid + amount;
    const full = paid >= inv.total;
    const [row] = await tx.update(invoices).set({ paid, status: full ? "paid" : "open", paidAt: full ? deps.now?.() ?? new Date() : null }).where(eq(invoices.id, inv.id)).returning();
    if (inv.appointmentId) {
      const a = await tx.query.appointments.findFirst({ where: eq(appointments.id, inv.appointmentId) });
      if (a) await tx.update(appointments).set({ amountPaid: a.amountPaid + charge, paymentStatus: full ? "paid" : "deposit_paid", updatedAt: new Date() }).where(eq(appointments.id, a.id));
    }
    if (full) {
      // Monthly yard invoices cover several visits: mark each one paid.
      const others = inv.appointmentIds.filter((x) => x !== inv.appointmentId);
      if (others.length) await tx.update(appointments).set({ paymentStatus: "paid", amountPaid: sql`${appointments.subtotal}`, updatedAt: new Date() }).where(inArray(appointments.id, others));
      for (const l of inv.lines) if (l.kind === "product" && l.refId) await tx.update(products).set({ stock: sql`${products.stock} - ${l.qty}` }).where(eq(products.id, l.refId));
      for (const u of extra?.usedCredits ?? []) await tx.update(clientPackages).set({ credits: sql`jsonb_set(${clientPackages.credits}, ${`{${u.serviceId}}`}::text[], to_jsonb(greatest(0, (${clientPackages.credits}->>${u.serviceId})::int - 1)))` }).where(eq(clientPackages.id, u.clientPackageId));
      // Paying a past-due membership invoice by link brings the membership back.
      for (const l of inv.lines) if (l.kind === "membership" && l.refId) {
        const m = await tx.query.clientMemberships.findFirst({ where: eq(clientMemberships.id, l.refId) });
        const plan = m ? await tx.query.membershipPlans.findFirst({ where: eq(membershipPlans.id, m.planId) }) : null;
        if (m && plan && m.status !== "active") await tx.update(clientMemberships).set({ status: "active", periodEnd: addMonthIso(m.periodEnd), creditsLeft: plan.includedPerMonth, failedAttempts: 0, retryOn: null, pastDueInvoiceId: null }).where(eq(clientMemberships.id, m.id));
      }
      if (extra?.membershipCredit) await tx.update(clientMemberships).set({ creditsLeft: sql`greatest(0, ${clientMemberships.creditsLeft} - 1)` }).where(eq(clientMemberships.id, extra.membershipCredit.id));
    }
    return row!;
  });
}

/** Takes payment for an invoice by the chosen method. Card links return a client secret for Stripe's Payment Element. */
export async function collect(deps: Deps, b: Business, inv: Invoice, method: PayMethod, extra?: Parameters<typeof settle>[6], readerId?: string, giftCode?: string) {
  const due = inv.total - inv.paid;
  if (inv.status === "void") throw new HttpError(409, "This invoice was voided.", "void");
  // Fully covered (package credit, membership, deposit): close it out so credits are used and the visit is marked paid.
  if (due <= 0) return { invoice: inv.status === "paid" ? inv : await settle(deps, b, inv, 0, inv.paid ? "card" : "package", null, extra), status: "paid" as const };
  if (method === "gift_card") {
    const g = giftCode ? await findGiftCard(deps, b.id, giftCode) : null;
    if (!g || g.status !== "active") throw new HttpError(400, "That gift card isn't valid.", "bad_gift_card");
    if (g.balance <= 0) throw new HttpError(400, "That gift card has no balance left.", "bad_gift_card");
    const taken = await drawGiftCard(deps.db, g.id, due);
    const row = await settle(deps, b, inv, taken, "gift_card", `gift:${g.id}:${inv.id}:${inv.paid}`, extra);
    return { invoice: row, status: row.status === "paid" ? ("paid" as const) : ("partial" as const), giftCardBalance: g.balance - taken, remaining: row.total - row.paid };
  }
  if (method === "cash" || method === "check" || method === "other" || method === "venmo" || method === "zelle" || method === "cash_app" || method === "paypal") return { invoice: await settle(deps, b, inv, due, method, null, extra), status: "paid" as const };
  if (!b.stripeAccountId) throw new HttpError(409, "Connect Stripe in Settings to take card payments.", "stripe_not_connected");
  const client = inv.clientId ? await deps.db.query.clients.findFirst({ where: eq(clients.id, inv.clientId) }) : null;
  if (method === "card_on_file") {
    if (!client?.stripeCustomerId) throw new HttpError(409, "No card on file for this client.", "no_card");
    const r = await deps.payments.chargeSaved({ customerId: client.stripeCustomerId, amount: due, destination: b.stripeAccountId, applicationFee: await (await import("./usage.ts")).planCardFee(deps, b, due), description: `${b.name} invoice #${inv.number}`, metadata: { businessId: b.id, invoiceId: inv.id } });
    if (r.status !== "succeeded") throw new HttpError(402, r.status === "no_card" ? "No card on file for this client." : "The card was declined.", "card_declined");
    return { invoice: await settle(deps, b, inv, due, "card_on_file", r.id, extra), status: "paid" as const };
  }
  if (method === "terminal") {
    if (!readerId) throw new HttpError(400, "Choose a card reader.", "no_reader");
    const { paymentIntentId } = await deps.payments.processOnReader({ readerId, amount: due, destination: b.stripeAccountId, description: `${b.name} invoice #${inv.number}`, metadata: { businessId: b.id, invoiceId: inv.id } });
    const [row] = await deps.db.update(invoices).set({ stripePaymentIntentId: paymentIntentId }).where(eq(invoices.id, inv.id)).returning();
    return { invoice: row!, status: "pending" as const, onReader: true };
  }
  const pi = await deps.payments.createPaymentIntent({ amount: due, currency: "usd", destination: b.stripeAccountId, applicationFee: 0, description: `${b.name} invoice #${inv.number}`, metadata: { businessId: b.id, invoiceId: inv.id } });
  const [row] = await deps.db.update(invoices).set({ stripePaymentIntentId: pi.id }).where(eq(invoices.id, inv.id)).returning();
  return { invoice: row!, status: "pending" as const, clientSecret: pi.clientSecret, payUrl: `${deps.config.webUrl}/i/${inv.token}` };
}

/** After the customer pays a card link: checks the intent with Stripe and records it once. */
export async function confirmCardLink(deps: Deps, b: Business, inv: Invoice) {
  if (!inv.stripePaymentIntentId) return inv;
  const pi = await deps.payments.retrievePaymentIntent(inv.stripePaymentIntentId);
  if (pi.metadata.invoiceId !== inv.id) throw new HttpError(400, "Payment doesn't match this invoice.", "payment_mismatch");
  if (pi.status !== "succeeded") return inv;
  const row = await settle(deps, b, inv, pi.amount, pi.id.startsWith("pi_") && inv.stripePaymentIntentId === pi.id ? "card" : "card", pi.id);
  if (row.status === "paid" && row.appointmentId) {
    await deps.db.update(appointments).set({ status: "completed", completedAt: new Date(), updatedAt: new Date() }).where(and(eq(appointments.id, row.appointmentId), inArray(appointments.status, ["confirmed", "checked_in", "in_progress", "ready"])));
  }
  return row;
}

export async function createInvoice(deps: Deps, b: Business, v: { clientId: string | null; appointmentId?: string | null; lines: InvoiceLine[]; discount?: number; tip?: number; tipStaffId?: string | null; usePackage?: boolean; note?: string; dueDate?: string | null; alreadyPaid?: number; promoCode?: string }) {
  const pr = await price(deps, b, v.clientId, v.lines, { usePackage: v.usePackage, discount: v.discount, tip: v.tip, promoCode: v.promoCode });
  const [inv] = await deps.db.insert(invoices).values({
    businessId: b.id, clientId: v.clientId, appointmentId: v.appointmentId ?? null, number: await nextNumber(deps, b.id), token: newToken(),
    lines: pr.lines, subtotal: pr.subtotal, discount: pr.discount, tax: pr.tax, tip: pr.tip, tipStaffId: v.tipStaffId ?? null, total: pr.total,
    paid: Math.min(v.alreadyPaid ?? 0, pr.total), status: "open", note: v.note ?? "", dueDate: v.dueDate ?? null,
  }).returning();
  return { invoice: inv!, priced: pr };
}

/** Checkout for a visit: one invoice per visit (re-priced if checkout is redone before payment). Deposits already paid count. */
export async function checkoutAppointment(deps: Deps, b: Business, apptId: string, p: { products: { productId: string; qty: number }[]; tip: number; tipStaffId?: string | null; discount: number; usePackage: boolean; method: PayMethod; readerId?: string; promoCode?: string; giftCode?: string }) {
  const a = await deps.db.query.appointments.findFirst({ where: and(eq(appointments.id, apptId), eq(appointments.businessId, b.id)) });
  if (!a) throw notFound("Appointment");
  if (["cancelled", "no_show", "skipped"].includes(a.status)) throw new HttpError(409, "This visit was cancelled.", "bad_status");
  const prior = await deps.db.query.invoices.findFirst({ where: and(eq(invoices.appointmentId, a.id), eq(invoices.status, "paid")) });
  if (prior) throw new HttpError(409, `Already paid on invoice #${prior.number}.`, "already_paid");
  await deps.db.update(invoices).set({ status: "void" }).where(and(eq(invoices.appointmentId, a.id), eq(invoices.status, "open")));
  const lines = await appointmentLines(deps, b, a.id, p.products);
  const { invoice, priced } = await createInvoice(deps, b, { clientId: a.clientId, appointmentId: a.id, lines, discount: p.discount, tip: p.tip, tipStaffId: p.tipStaffId ?? a.staffId, usePackage: p.usePackage, alreadyPaid: a.amountPaid, promoCode: p.promoCode });
  if (priced.promo) await claimPromo(deps.db, priced.promo.id);
  const res = await collect(deps, b, invoice, p.method, { usedCredits: priced.usedCredits, membershipCredit: priced.membershipCredit }, p.readerId, p.giftCode);
  if (res.status === "paid" && ["checked_in", "in_progress", "ready", "confirmed"].includes(a.status)) {
    await deps.db.update(appointments).set({ status: "completed", completedAt: new Date(), updatedAt: new Date() }).where(eq(appointments.id, a.id));
  }
  return res;
}

/** No-show fee: a % of the visit, charged to the card on file when there is one; otherwise left on an open invoice. */
export async function chargeNoShow(deps: Deps, b: Business, a: typeof appointments.$inferSelect) {
  const pct = settingsOf(b).noShowFeePct;
  const fee = Math.round(a.subtotal * pct / 100) - a.amountPaid;
  if (pct <= 0 || fee <= 0) return null;
  await deps.db.update(appointments).set({ cancellationFee: fee + a.amountPaid }).where(eq(appointments.id, a.id));
  const { invoice } = await createInvoice(deps, b, { clientId: a.clientId, appointmentId: a.id, lines: [{ kind: "fee", name: `No-show fee (${pct}%)`, qty: 1, unitPrice: fee, amount: fee, taxable: false }] });
  try { return (await collect(deps, b, invoice, "card_on_file")).invoice; } catch { return invoice; }
}

/** Saved card: create/find the Stripe customer for this client and start a SetupIntent. */
export async function cardSetup(deps: Deps, b: Business, c: Client) {
  const id = await deps.payments.ensureCustomer({ email: c.email, name: `${c.firstName} ${c.lastName}`.trim(), existingId: c.stripeCustomerId, metadata: { businessId: b.id, clientId: c.id } });
  if (id !== c.stripeCustomerId) await deps.db.update(clients).set({ stripeCustomerId: id }).where(eq(clients.id, c.id));
  return deps.payments.setupIntent(id);
}

export async function clientInvoices(deps: Deps, clientId: string) {
  return deps.db.select().from(invoices).where(eq(invoices.clientId, clientId)).orderBy(desc(invoices.createdAt)).limit(100);
}
