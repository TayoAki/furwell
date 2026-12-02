import { requireFeature } from "../services/usage.ts";
import { addDaysIso, zonedParts, zonedToUtc } from "@furwell/core";
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { appointments, businesses, clientMemberships, clientPackages, clients, invoices, membershipPlans, packages, payments, products, services, staff } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound, query } from "../lib/http.ts";
import { addMonth, chargeMembership } from "../services/automations.ts";
import { cardSetup, checkoutAppointment, clientInvoices, collect, confirmCardLink, createInvoice } from "../services/checkout.ts";
import { isIsoDate } from "@furwell/core";

const uuid = z.string().uuid();
const isoDate = z.string().refine(isIsoDate, "must be YYYY-MM-DD");
const cents = z.number().int().min(0).max(10_000_000);
const method = z.enum(["card_on_file", "cash", "check", "card_link", "terminal", "gift_card", "venmo", "zelle", "cash_app", "paypal", "other"]);

export function checkoutAdmin(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  const today = (c: { get: (k: "business") => Env["Variables"]["business"] }) => zonedParts(deps.now?.() ?? new Date(), c.get("business").timezone).date;
  const client = async (bid: string, id: string) => {
    const cl = await db.query.clients.findFirst({ where: and(eq(clients.id, id), eq(clients.businessId, bid)) });
    if (!cl) throw notFound("Client");
    return cl;
  };

  /* ------------------------------------ checkout ------------------------------------ */
  /** Preview the bill (membership perks, package credits, tax) without charging. */
  r.post("/:businessId/appointments/:id/bill", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({ products: z.array(z.object({ productId: uuid, qty: z.number().int().min(1).max(99) })).default([]), tip: cents.default(0), discount: cents.default(0), usePackage: z.boolean().default(true), promoCode: z.string().max(40).optional() }));
    const b = c.get("business");
    const a = await db.query.appointments.findFirst({ where: and(eq(appointments.id, c.req.param("id")), eq(appointments.businessId, b.id)) });
    if (!a) throw notFound("Appointment");
    const { appointmentLines, price } = await import("../services/checkout.ts");
    const pr = await price(deps, b, a.clientId, await appointmentLines(deps, b, a.id, p.products), p);
    const cl = await db.query.clients.findFirst({ where: eq(clients.id, a.clientId) });
    return c.json({ ...pr, alreadyPaid: a.amountPaid, due: Math.max(0, pr.total - a.amountPaid), cardOnFile: !!cl?.stripeCustomerId, cards: cl?.stripeCustomerId ? await deps.payments.listCards(cl.stripeCustomerId) : [] });
  });
  r.post("/:businessId/appointments/:id/checkout", can("appointments.own"), async (c) => {
    const p = await body(c, z.object({
      products: z.array(z.object({ productId: uuid, qty: z.number().int().min(1).max(99) })).default([]),
      tip: cents.default(0), tipStaffId: uuid.nullable().optional(), discount: cents.default(0), usePackage: z.boolean().default(true), method, readerId: z.string().max(60).optional(),
      promoCode: z.string().max(40).optional(), giftCode: z.string().max(40).optional(),
    }));
    if (p.discount > 0 && !["owner", "manager", "front_desk"].includes(c.get("membership").role)) throw new HttpError(403, "Ask the front desk to add a discount.", "forbidden");
    return c.json(await checkoutAppointment(deps, c.get("business"), c.req.param("id"), p), 201);
  });

  /* ------------------------------------ invoices ------------------------------------ */
  r.get("/:businessId/invoices", can("clients.manage"), async (c) => {
    const q = query(c, z.object({ status: z.enum(["open", "paid", "void", "draft"]).optional(), clientId: uuid.optional() }));
    const rows = await db.select({ i: invoices, c: { firstName: clients.firstName, lastName: clients.lastName } }).from(invoices).leftJoin(clients, eq(clients.id, invoices.clientId))
      .where(and(eq(invoices.businessId, c.get("business").id), q.status ? eq(invoices.status, q.status) : undefined, q.clientId ? eq(invoices.clientId, q.clientId) : undefined)).orderBy(desc(invoices.createdAt)).limit(300);
    return c.json({ invoices: rows.map((x) => ({ ...x.i, client: x.c, url: `${deps.config.webUrl}/i/${x.i.token}` })) });
  });
  r.post("/:businessId/invoices", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({
      clientId: uuid, dueDate: isoDate.optional(), note: z.string().max(2000).optional(), send: z.boolean().default(true),
      lines: z.array(z.object({ name: z.string().min(1).max(120), qty: z.number().int().min(1).max(999), unitPrice: cents, taxable: z.boolean().default(false), productId: uuid.optional() })).min(1).max(50),
    }));
    const b = c.get("business");
    const cl = await client(b.id, p.clientId);
    const { invoice } = await createInvoice(deps, b, { clientId: cl.id, note: p.note, dueDate: p.dueDate, lines: p.lines.map((l) => ({ kind: l.productId ? "product" : "custom", refId: l.productId ?? null, name: l.name, qty: l.qty, unitPrice: l.unitPrice, amount: l.qty * l.unitPrice, taxable: l.taxable })) });
    if (p.send) {
      const { sendToClient } = await import("../services/messaging.ts");
      await sendToClient(deps, b, cl, `${b.name} sent you invoice #${invoice.number} for $${(invoice.total / 100).toFixed(2)}. Pay here: ${deps.config.webUrl}/i/${invoice.token}`, { source: "invoice", subject: `Invoice #${invoice.number}`, prefer: "email" });
    }
    return c.json({ invoice, url: `${deps.config.webUrl}/i/${invoice.token}` }, 201);
  });
  const ownInvoice = async (bid: string, id: string) => {
    const inv = await db.query.invoices.findFirst({ where: and(eq(invoices.id, id), eq(invoices.businessId, bid)) });
    if (!inv) throw notFound("Invoice");
    return inv;
  };
  r.post("/:businessId/invoices/:id/pay", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ method, readerId: z.string().max(60).optional(), giftCode: z.string().max(40).optional() }));
    const b = c.get("business");
    return c.json(await collect(deps, b, await ownInvoice(b.id, c.req.param("id")), p.method, undefined, p.readerId, p.giftCode));
  });
  r.post("/:businessId/invoices/:id/void", can("business.manage"), async (c) => {
    const inv = await ownInvoice(c.get("business").id, c.req.param("id"));
    if (inv.paid > 0) throw new HttpError(409, "Refund payments before voiding.", "has_payments");
    const [row] = await db.update(invoices).set({ status: "void" }).where(eq(invoices.id, inv.id)).returning();
    return c.json({ invoice: row });
  });

  /* ---------------------------------- card on file ---------------------------------- */
  r.post("/:businessId/clients/:id/card/setup", can("clients.manage"), async (c) => {
    const b = c.get("business");
    return c.json(await cardSetup(deps, b, await client(b.id, c.req.param("id"))));
  });
  r.get("/:businessId/clients/:id/billing", can("clients.view"), async (c) => {
    const b = c.get("business");
    const cl = await client(b.id, c.req.param("id"));
    const [pk, mem] = await Promise.all([
      db.select({ cp: clientPackages, name: packages.name }).from(clientPackages).innerJoin(packages, eq(packages.id, clientPackages.packageId)).where(eq(clientPackages.clientId, cl.id)),
      db.select({ m: clientMemberships, name: membershipPlans.name, price: membershipPlans.monthlyPrice }).from(clientMemberships).innerJoin(membershipPlans, eq(membershipPlans.id, clientMemberships.planId)).where(eq(clientMemberships.clientId, cl.id)),
    ]);
    return c.json({
      cards: cl.stripeCustomerId ? await deps.payments.listCards(cl.stripeCustomerId) : [],
      packages: pk.map((x) => ({ ...x.cp, name: x.name })),
      memberships: mem.map((x) => ({ ...x.m, name: x.name, monthlyPrice: x.price })),
      invoices: await clientInvoices(deps, cl.id),
    });
  });

  /* ------------------------------------ products ------------------------------------ */
  const productBody = z.object({ name: z.string().min(1).max(120), sku: z.string().max(60).nullable().optional(), price: cents, cost: cents.optional(), stock: z.number().int().min(-1000).max(100000).optional(), lowStock: z.number().int().min(0).max(10000).optional(), taxable: z.boolean().optional(), active: z.boolean().optional() });
  r.get("/:businessId/products", can("calendar.view"), async (c) => c.json({ products: await db.select().from(products).where(eq(products.businessId, c.get("business").id)).orderBy(asc(products.name)) }));
  r.post("/:businessId/products", can("catalog.manage"), async (c) => {
    const p = await body(c, productBody);
    const [row] = await db.insert(products).values({ ...p, businessId: c.get("business").id }).returning();
    return c.json({ product: row }, 201);
  });
  r.patch("/:businessId/products/:id", can("catalog.manage"), async (c) => {
    const p = await body(c, productBody.partial());
    const [row] = await db.update(products).set(p).where(and(eq(products.id, c.req.param("id")), eq(products.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Product");
    return c.json({ product: row });
  });

  /* ------------------------------ packages & memberships ------------------------------ */
  const pkgBody = z.object({ name: z.string().min(1).max(120), price: cents, items: z.array(z.object({ serviceId: uuid, qty: z.number().int().min(1).max(100) })).min(1).max(20), validDays: z.number().int().min(1).max(3650).optional(), active: z.boolean().optional() });
  r.get("/:businessId/packages", can("calendar.view"), async (c) => c.json({ packages: await db.select().from(packages).where(eq(packages.businessId, c.get("business").id)).orderBy(asc(packages.createdAt)) }));
  r.post("/:businessId/packages", can("catalog.manage"), async (c) => {
    requireFeature(deps, c.get("business"), "memberships");
    const p = await body(c, pkgBody);
    const bid = c.get("business").id;
    const owned = await db.select({ id: services.id }).from(services).where(and(eq(services.businessId, bid), inArray(services.id, p.items.map((i) => i.serviceId))));
    if (owned.length !== new Set(p.items.map((i) => i.serviceId)).size) throw new HttpError(400, "Unknown service in package.", "bad_service");
    const [row] = await db.insert(packages).values({ ...p, businessId: bid }).returning();
    return c.json({ package: row }, 201);
  });
  r.patch("/:businessId/packages/:id", can("catalog.manage"), async (c) => {
    const p = await body(c, pkgBody.partial());
    const [row] = await db.update(packages).set(p).where(and(eq(packages.id, c.req.param("id")), eq(packages.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Package");
    return c.json({ package: row });
  });
  r.post("/:businessId/clients/:id/packages", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ packageId: uuid, method }));
    const b = c.get("business");
    const cl = await client(b.id, c.req.param("id"));
    const pkg = await db.query.packages.findFirst({ where: and(eq(packages.id, p.packageId), eq(packages.businessId, b.id), eq(packages.active, true)) });
    if (!pkg) throw notFound("Package");
    const { invoice } = await createInvoice(deps, b, { clientId: cl.id, lines: [{ kind: "package", refId: pkg.id, name: pkg.name, qty: 1, unitPrice: pkg.price, amount: pkg.price, taxable: false }] });
    const res = await collect(deps, b, invoice, p.method);
    if (res.status !== "paid") return c.json({ ...res, note: "The package is added once this invoice is paid." }, 201);
    const credits = Object.fromEntries(pkg.items.map((i) => [i.serviceId, i.qty]));
    const [cp] = await db.insert(clientPackages).values({ businessId: b.id, clientId: cl.id, packageId: pkg.id, credits, expiresOn: addDaysIso(today(c), pkg.validDays) }).returning();
    return c.json({ ...res, clientPackage: cp }, 201);
  });

  const memBody = z.object({ name: z.string().min(1).max(120), monthlyPrice: cents, discountPct: z.number().int().min(0).max(100).optional(), includedServiceId: uuid.nullable().optional(), includedPerMonth: z.number().int().min(0).max(31).optional(), active: z.boolean().optional() });
  r.get("/:businessId/membership-plans", can("calendar.view"), async (c) => {
    const bid = c.get("business").id;
    const rows = await db.select().from(membershipPlans).where(eq(membershipPlans.businessId, bid)).orderBy(asc(membershipPlans.createdAt));
    const counts = await db.select({ id: clientMemberships.planId, n: sql<number>`count(*)::int` }).from(clientMemberships).where(and(eq(clientMemberships.businessId, bid), eq(clientMemberships.status, "active"))).groupBy(clientMemberships.planId);
    return c.json({ plans: rows.map((p) => ({ ...p, members: counts.find((x) => x.id === p.id)?.n ?? 0 })) });
  });
  r.post("/:businessId/membership-plans", can("catalog.manage"), async (c) => {
    requireFeature(deps, c.get("business"), "memberships");
    const p = await body(c, memBody);
    const [row] = await db.insert(membershipPlans).values({ ...p, businessId: c.get("business").id }).returning();
    return c.json({ plan: row }, 201);
  });
  r.patch("/:businessId/membership-plans/:id", can("catalog.manage"), async (c) => {
    const p = await body(c, memBody.partial());
    const [row] = await db.update(membershipPlans).set(p).where(and(eq(membershipPlans.id, c.req.param("id")), eq(membershipPlans.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Membership plan");
    return c.json({ plan: row });
  });
  /** Enrol a client: first month is charged now (card on file, or cash/check recorded), then monthly by the scheduler. */
  r.post("/:businessId/clients/:id/memberships", can("clients.manage"), async (c) => {
    const p = await body(c, z.object({ planId: uuid, method: z.enum(["card_on_file", "cash", "check"]).default("card_on_file") }));
    const b = c.get("business");
    const cl = await client(b.id, c.req.param("id"));
    const plan = await db.query.membershipPlans.findFirst({ where: and(eq(membershipPlans.id, p.planId), eq(membershipPlans.businessId, b.id), eq(membershipPlans.active, true)) });
    if (!plan) throw notFound("Membership plan");
    const live = await db.query.clientMemberships.findFirst({ where: and(eq(clientMemberships.clientId, cl.id), inArray(clientMemberships.status, ["active", "past_due"])) });
    if (live) throw new HttpError(409, "This client already has a membership.", "has_membership");
    const t = today(c);
    const [m] = await db.insert(clientMemberships).values({ businessId: b.id, clientId: cl.id, planId: plan.id, periodEnd: addMonth(t), creditsLeft: plan.includedPerMonth }).returning();
    let ok = true;
    if (p.method === "card_on_file") ok = await chargeMembership(deps, b, cl, plan, m!.id, t);
    else await db.insert(payments).values({ businessId: b.id, kind: "membership", amount: plan.monthlyPrice, status: "succeeded", method: p.method });
    if (!ok) { await db.delete(clientMemberships).where(eq(clientMemberships.id, m!.id)); throw new HttpError(402, "Couldn't charge the card on file. Save a card first.", "card_declined"); }
    return c.json({ membership: m }, 201);
  });
  r.post("/:businessId/memberships/:id/cancel", can("clients.manage"), async (c) => {
    const [row] = await db.update(clientMemberships).set({ status: "cancelled" }).where(and(eq(clientMemberships.id, c.req.param("id")), eq(clientMemberships.businessId, c.get("business").id))).returning();
    if (!row) throw notFound("Membership");
    return c.json({ membership: row });
  });

  /* --------------------------------- commission & payroll --------------------------------- */
  r.get("/:businessId/reports/payroll", can("reports.view"), async (c) => {
    const q = query(c, z.object({ from: isoDate, to: isoDate }));
    const b = c.get("business");
    const from = zonedToUtc(q.from, 0, b.timezone);
    const to = zonedToUtc(addDaysIso(q.to, 1), 0, b.timezone);
    const people = await db.select().from(staff).where(eq(staff.businessId, b.id));
    const svc = await db.select({ staffId: appointments.staffId, revenue: sql<number>`coalesce(sum(${appointments.subtotal}), 0)::int`, visits: sql<number>`count(*)::int` }).from(appointments)
      .where(and(eq(appointments.businessId, b.id), eq(appointments.status, "completed"), sql`coalesce(${appointments.completedAt}, ${appointments.startsAt}, ${appointments.checkIn}::timestamptz) >= ${from.toISOString()}::timestamptz`, sql`coalesce(${appointments.completedAt}, ${appointments.startsAt}, ${appointments.checkIn}::timestamptz) < ${to.toISOString()}::timestamptz`))
      .groupBy(appointments.staffId);
    const tips = await db.select({ staffId: payments.staffId, tips: sql<number>`coalesce(sum(${payments.amount}), 0)::int` }).from(payments)
      .where(and(eq(payments.businessId, b.id), eq(payments.kind, "tip"), gte(payments.createdAt, from), lt(payments.createdAt, to))).groupBy(payments.staffId);
    const rows = people.map((s) => {
      const v = svc.find((x) => x.staffId === s.id);
      const revenue = v?.revenue ?? 0;
      const commission = Math.round(revenue * s.commissionPct / 100);
      const tip = tips.find((x) => x.staffId === s.id)?.tips ?? 0;
      return { staffId: s.id, name: s.name, commissionPct: s.commissionPct, visits: v?.visits ?? 0, revenue, commission, tips: tip, payout: commission + tip };
    });
    return c.json({ from: q.from, to: q.to, staff: rows, totals: { revenue: rows.reduce((t, r) => t + r.revenue, 0), payout: rows.reduce((t, r) => t + r.payout, 0), tips: rows.reduce((t, r) => t + r.tips, 0) } });
  });

  return r;
}

/** Customer-facing: view and pay an invoice by link, save a card for faster checkout. */
export function checkoutPublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  const byToken = async (token: string) => {
    const [row] = await db.select({ i: invoices, b: businesses }).from(invoices).innerJoin(businesses, eq(businesses.id, invoices.businessId)).where(eq(invoices.token, token));
    if (!row) throw notFound("Invoice");
    return row;
  };
  r.get("/invoices/:token", async (c) => {
    const { i, b } = await byToken(c.req.param("token"));
    const cl = i.clientId ? await db.query.clients.findFirst({ where: eq(clients.id, i.clientId) }) : null;
    const { token: _t, stripePaymentIntentId: _p, ...inv } = i;
    return c.json({ invoice: inv, business: { name: b.name, slug: b.slug, phone: b.phone, address: b.address, acceptsCards: b.chargesEnabled }, client: cl ? { firstName: cl.firstName, lastName: cl.lastName } : null, paymentsLive: deps.payments.live });
  });
  r.post("/invoices/:token/pay", async (c) => {
    const { i, b } = await byToken(c.req.param("token"));
    if (i.status === "paid") return c.json({ status: "paid" });
    const res = await collect(deps, b, i, "card_link");
    return c.json({ status: res.status, clientSecret: "clientSecret" in res ? res.clientSecret : null });
  });
  r.post("/invoices/:token/confirm", async (c) => {
    const { i, b } = await byToken(c.req.param("token"));
    const inv = await confirmCardLink(deps, b, i);
    return c.json({ status: inv.status, paid: inv.paid });
  });
  r.post("/me/businesses/:slug/card/setup", authed(deps), async (c) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, c.req.param("slug")) });
    if (!b) throw notFound("Business");
    const u = c.get("user");
    let cl = await db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.userId, u.id)) });
    if (!cl) {
      const [first, ...rest] = (u.name || u.email.split("@")[0]!).split(" ");
      [cl] = await db.insert(clients).values({ businessId: b.id, userId: u.id, email: u.email, phone: u.phone, firstName: first ?? "Client", lastName: rest.join(" "), source: "booking_link" }).returning();
    }
    return c.json(await cardSetup(deps, b, cl!));
  });
  return r;
}
