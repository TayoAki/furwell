/**
 * Quotes: a custom price the customer approves. A quote has 1–3 options; the customer opens a private link, picks one,
 * signs any required agreement and pays the deposit, and the job is booked on the event engine. Works for any trade
 * that takes event jobs (balloon decor first); follow-ups and expiry run from automations.
 */
import { addDaysIso, quoteTotals, type OfferLine } from "@furwell/core";
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { agreements, agreementSignatures, clients, quoteOptions, quotes, services } from "../db/schema.ts";
import { HttpError, notFound } from "../lib/http.ts";
import { missingAgreements } from "../routes/crm.ts";
import { useAi } from "./byo-ai.ts";
import { bookEventJob, eventSettingsOf, notifyNewJob } from "./events.ts";
import { once, sendToClient } from "./messaging.ts";
import { startOnlinePayment } from "./booking.ts";
import { notifyStaff } from "./push.ts";

type Quote = typeof quotes.$inferSelect;
type Option = typeof quoteOptions.$inferSelect;
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const todayOf = (deps: Pick<Deps, "now">, b: Pick<Business, "timezone">) => new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(deps.now?.() ?? new Date());
export const quoteLink = (deps: Deps, q: Pick<Quote, "token">) => `${deps.config.webUrl}/q/${q.token}`;

export interface QuoteFields {
  title?: string;
  eventDate?: string | null;
  installFromMin?: number | null;
  readyByMin?: number | null;
  takedown?: boolean;
  takedownDate?: string | null;
  takedownFromMin?: number | null;
  venue?: string;
  venueAddress?: string | null;
  message?: string;
  details?: Record<string, string | string[]>;
  photos?: string[];
  discount?: number;
  taxPct?: number;
  depositPct?: number;
  validUntil?: string | null;
}
export interface OptionInput { name: string; description?: string; lines: OfferLine[]; photoUrl?: string | null }

const withTotals = (q: Quote, o: Option) => ({ ...o, ...quoteTotals(o.lines, { discount: q.discount, taxPct: q.taxPct, depositPct: q.depositPct }) });

export async function loadQuote(deps: Deps, businessId: string, id: string) {
  const q = await deps.db.query.quotes.findFirst({ where: and(eq(quotes.id, id), eq(quotes.businessId, businessId)) });
  if (!q) throw notFound("Quote");
  return q;
}

export async function quoteView(deps: Deps, q: Quote) {
  const [opts, c] = await Promise.all([
    deps.db.select().from(quoteOptions).where(eq(quoteOptions.quoteId, q.id)).orderBy(asc(quoteOptions.sort)),
    deps.db.query.clients.findFirst({ where: eq(clients.id, q.clientId) }),
  ]);
  return { ...q, options: opts.map((o) => withTotals(q, o)), client: c ? { id: c.id, firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone } : null, link: quoteLink(deps, q) };
}

export async function createQuote(deps: Deps, b: Business, input: QuoteFields & { clientId: string; leadId?: string | null; options?: OptionInput[] }) {
  const c = await deps.db.query.clients.findFirst({ where: and(eq(clients.id, input.clientId), eq(clients.businessId, b.id)) });
  if (!c) throw notFound("Client");
  const s = eventSettingsOf(b);
  const q = await deps.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quote_no:${b.id}`}))`);
    const [{ n }] = (await tx.select({ n: sql<number>`coalesce(max(${quotes.number}), 1000)::int` }).from(quotes).where(eq(quotes.businessId, b.id))) as [{ n: number }];
    const { options: _o, clientId, leadId, ...fields } = input;
    const [row] = await tx.insert(quotes).values({
      ...fields, businessId: b.id, clientId, leadId: leadId ?? null, number: n + 1, token: randomBytes(18).toString("base64url"),
      depositPct: input.depositPct ?? (b.settings.depositPct || 50),
      validUntil: input.validUntil ?? addDaysIso(todayOf(deps, b), s.quoteValidDays),
    }).returning();
    return row!;
  });
  if (input.options?.length) await setOptions(deps, b, q, input.options);
  return q;
}

export async function updateQuote(deps: Deps, b: Business, q: Quote, input: QuoteFields) {
  if (q.status === "accepted") throw new HttpError(400, "This quote was accepted. Change the booking instead.", "quote_accepted");
  const [row] = await deps.db.update(quotes).set({ ...input, updatedAt: new Date() }).where(eq(quotes.id, q.id)).returning();
  return row!;
}

/** Replaces the options. Lines tied to a catalog item keep the item's photo when none is given. */
export async function setOptions(deps: Deps, b: Business, q: Quote, options: OptionInput[]) {
  if (q.status === "accepted") throw new HttpError(400, "This quote was accepted. Change the booking instead.", "quote_accepted");
  if (options.length > 3) throw new HttpError(400, "Up to 3 options.", "too_many_options");
  const ids = [...new Set(options.flatMap((o) => o.lines.map((l) => l.serviceId).filter((x): x is string => !!x)))];
  const svc = ids.length ? await deps.db.select({ id: services.id, photoUrl: services.photoUrl }).from(services).where(and(eq(services.businessId, b.id), inArray(services.id, ids))) : [];
  if (svc.length !== ids.length) throw new HttpError(400, "One of those items isn't in your catalog.", "bad_item");
  await deps.db.transaction(async (tx) => {
    await tx.delete(quoteOptions).where(eq(quoteOptions.quoteId, q.id));
    if (options.length) await tx.insert(quoteOptions).values(options.map((o, i) => ({
      quoteId: q.id, name: o.name, description: o.description ?? "", photoUrl: o.photoUrl ?? null, sort: i,
      lines: o.lines.map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: Math.round(l.unitPrice), serviceId: l.serviceId ?? null, photoUrl: l.photoUrl ?? svc.find((x) => x.id === l.serviceId)?.photoUrl ?? null })),
    })));
  });
}

export async function sendQuote(deps: Deps, b: Business, q: Quote) {
  const opts = await deps.db.select().from(quoteOptions).where(eq(quoteOptions.quoteId, q.id));
  if (!opts.length || opts.every((o) => !o.lines.length)) throw new HttpError(400, "Add at least one option with items before sending.", "empty_quote");
  if (q.status === "accepted") throw new HttpError(400, "This quote was already accepted.", "quote_accepted");
  const c = (await deps.db.query.clients.findFirst({ where: eq(clients.id, q.clientId) }))!;
  const now = deps.now?.() ?? new Date();
  const validUntil = q.validUntil && q.validUntil >= todayOf(deps, b) ? q.validUntil : addDaysIso(todayOf(deps, b), eventSettingsOf(b).quoteValidDays);
  const [row] = await deps.db.update(quotes).set({ status: "sent", sentAt: now, validUntil, updatedAt: now }).where(eq(quotes.id, q.id)).returning();
  const lowest = Math.min(...opts.map((o) => quoteTotals(o.lines, { discount: q.discount, taxPct: q.taxPct }).total));
  const body = `Hi ${c.firstName || "there"}, here's your quote from ${b.name}${q.eventDate ? ` for ${q.eventDate}` : ""}${opts.length > 1 ? ` (${opts.length} options, from ${money(lowest)})` : ` (${money(lowest)})`}: ${quoteLink(deps, q)}`;
  await sendToClient(deps, b, c, body, { source: "quote", subject: `Your quote from ${b.name}` });
  return row!;
}

/** The customer's view. Marks it viewed the first time and expires it when it's past its date. */
export async function publicQuote(deps: Deps, token: string) {
  let q = await deps.db.query.quotes.findFirst({ where: eq(quotes.token, token) });
  if (!q || q.status === "draft") throw notFound("Quote");
  const b = (await deps.db.query.businesses.findFirst({ where: (t, { eq: e }) => e(t.id, q!.businessId) }))!;
  const today = todayOf(deps, b);
  if ((q.status === "sent" || q.status === "viewed") && q.validUntil && q.validUntil < today) [q] = await deps.db.update(quotes).set({ status: "expired" }).where(eq(quotes.id, q.id)).returning();
  if (q!.status === "sent") {
    [q] = await deps.db.update(quotes).set({ status: "viewed", viewedAt: deps.now?.() ?? new Date() }).where(eq(quotes.id, q!.id)).returning();
    await notifyStaff(deps, b.id, "Quote opened", `Quote #${q!.number} was just opened.`, { data: { quoteId: q!.id, kind: "quote" } }).catch(() => 0);
  }
  const view = await quoteView(deps, q!);
  const missing = await missingAgreements(deps, b.id, q!.clientId, "event");
  const agreementsToSign = missing.length ? await deps.db.select({ id: agreements.id, title: agreements.title, body: agreements.body }).from(agreements).where(inArray(agreements.id, missing.map((m) => m.id))) : [];
  const appt = q!.appointmentId ? await deps.db.query.appointments.findFirst({ where: (t, { eq: e }) => e(t.id, q!.appointmentId!) }) : null;
  return {
    business: { name: b.name, slug: b.slug, phone: b.phone, email: b.email, city: b.city, brandColor: b.site?.brandColor ?? null, acceptsOnlinePayment: b.chargesEnabled, nonRefundableDeposit: eventSettingsOf(b).nonRefundableDeposit },
    quote: { ...view, token: undefined, clientId: undefined, leadId: undefined, client: view.client ? { firstName: view.client.firstName } : null },
    agreements: agreementsToSign,
    booking: appt ? { id: appt.id, ref: appt.ref, status: appt.status, total: appt.subtotal, paid: appt.amountPaid, depositDue: appt.depositDue, date: appt.checkIn } : null,
  };
}

/** Accept one option: sign what's needed, book the job (day limit checked), and start the deposit payment. */
export async function acceptQuote(deps: Deps, token: string, input: { optionId: string; signedName?: string; ip?: string | null; payOnline?: boolean }) {
  const q = await deps.db.query.quotes.findFirst({ where: eq(quotes.token, token) });
  if (!q || q.status === "draft") throw notFound("Quote");
  const b = (await deps.db.query.businesses.findFirst({ where: (t, { eq: e }) => e(t.id, q.businessId) }))! as Business;
  if (q.status === "accepted") return { already: true, appointment: await deps.db.query.appointments.findFirst({ where: (t, { eq: e }) => e(t.id, q.appointmentId!) }), payment: null };
  if (q.status === "declined") throw new HttpError(400, "This quote was declined. Ask for a new one.", "quote_declined");
  if (q.status === "expired" || (q.validUntil && q.validUntil < todayOf(deps, b))) throw new HttpError(400, `This quote expired. Contact ${b.name} for a new one.`, "quote_expired");
  if (!q.eventDate) throw new HttpError(400, "This quote has no event date yet.", "no_date");
  const opt = await deps.db.query.quoteOptions.findFirst({ where: and(eq(quoteOptions.id, input.optionId), eq(quoteOptions.quoteId, q.id)) });
  if (!opt) throw new HttpError(400, "Pick one of the options.", "bad_option");
  const missing = await missingAgreements(deps, b.id, q.clientId, "event");
  if (missing.length && (input.signedName ?? "").trim().length < 2) throw new HttpError(409, `Please sign: ${missing.map((m) => m.title).join(", ")}.`, "agreement_required");
  const res = await deps.db.transaction(async (tx) => {
    // Lock the quote row so a double click can't book twice.
    const [locked] = await tx.select().from(quotes).where(eq(quotes.id, q.id)).for("update");
    if (locked!.status === "accepted") return null;
    if (missing.length) {
      const rows = await tx.select().from(agreements).where(inArray(agreements.id, missing.map((m) => m.id)));
      await tx.insert(agreementSignatures).values(rows.map((a) => ({ agreementId: a.id, clientId: q.clientId, version: a.version, signedName: input.signedName!.trim(), ip: input.ip ?? null }))).onConflictDoNothing();
    }
    const job = await bookEventJob(deps, b, {
      clientId: q.clientId, date: q.eventDate!, lines: opt.lines, installFromMin: q.installFromMin, readyByMin: q.readyByMin,
      address: q.venueAddress, lat: q.lat, lng: q.lng, details: { ...q.details, ...(q.venue ? { venue: q.venue } : {}), option: opt.name },
      discount: q.discount, taxPct: q.taxPct, depositPct: q.depositPct, notes: q.message,
      takedown: q.takedown && q.takedownDate ? { date: q.takedownDate, fromMin: q.takedownFromMin } : null, source: "booking_link",
    }, tx as unknown as Deps["db"]);
    await tx.update(quotes).set({ status: "accepted", acceptedAt: deps.now?.() ?? new Date(), acceptedOptionId: opt.id, appointmentId: job.appointment.id, updatedAt: new Date() }).where(eq(quotes.id, q.id));
    return job;
  });
  if (!res) return { already: true, appointment: null, payment: null };
  const c = (await deps.db.query.clients.findFirst({ where: eq(clients.id, q.clientId) }))!;
  await notifyNewJob(deps, b, res.appointment, `Quote #${q.number} accepted by ${`${c.firstName} ${c.lastName}`.trim()} (${opt.name})`);
  await sendToClient(deps, b, c, `${b.name}: you're booked for ${q.eventDate}! Total ${money(res.appointment.subtotal)}${res.appointment.depositDue ? `, ${money(res.appointment.depositDue)} deposit` : ""}. Details: ${quoteLink(deps, q)}`, { source: "quote_accepted", subject: `Booked with ${b.name}` });
  const payment = input.payOnline !== false && b.stripeAccountId && b.chargesEnabled && res.appointment.depositDue > 0 ? await startOnlinePayment(deps, b, res.appointment) : null;
  return { already: false, appointment: res.appointment, payment };
}

export async function declineQuote(deps: Deps, token: string, reason?: string) {
  const q = await deps.db.query.quotes.findFirst({ where: eq(quotes.token, token) });
  if (!q || q.status === "draft") throw notFound("Quote");
  if (q.status === "accepted") throw new HttpError(400, "This quote was already accepted.", "quote_accepted");
  await deps.db.update(quotes).set({ status: "declined", declinedAt: new Date(), message: reason ? `${q.message}\n\nDeclined: ${reason}`.trim() : q.message }).where(eq(quotes.id, q.id));
  await notifyStaff(deps, q.businessId, "Quote declined", `Quote #${q.number} was declined.${reason ? ` "${reason.slice(0, 100)}"` : ""}`, { data: { quoteId: q.id, kind: "quote" } }).catch(() => 0);
}

/** Nudges on day 2 and day 5 after sending, a last call the day before it expires, then expiry. */
export async function runQuoteFollowUps(deps: Deps, b: Business, today: string) {
  const open = await deps.db.select({ q: quotes, c: clients }).from(quotes).innerJoin(clients, eq(clients.id, quotes.clientId)).where(and(eq(quotes.businessId, b.id), inArray(quotes.status, ["sent", "viewed"])));
  let n = 0;
  for (const { q, c } of open) {
    if (q.validUntil && q.validUntil < today) { await deps.db.update(quotes).set({ status: "expired" }).where(eq(quotes.id, q.id)); continue; }
    const sentDay = q.sentAt ? new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(q.sentAt) : today;
    const link = quoteLink(deps, q);
    const nudge = async (key: string, body: string) => { if (await once(deps, b.id, `quote:${q.id}:${key}`, () => sendToClient(deps, b, c, body, { source: "quote_follow_up", subject: `Your quote from ${b.name}` }))) n++; };
    if (q.validUntil && addDaysIso(today, 1) === q.validUntil) await nudge("last", `${b.name}: your quote${q.eventDate ? ` for ${q.eventDate}` : ""} expires tomorrow. Book here before the date fills: ${link}`);
    else if (today >= addDaysIso(sentDay, 5)) await nudge("d5", `${b.name}: still thinking it over? Dates fill up fast. Your quote: ${link}. Reply with any changes you'd like.`);
    else if (today >= addDaysIso(sentDay, 2)) await nudge("d2", `${b.name}: just checking you saw your quote${q.eventDate ? ` for ${q.eventDate}` : ""}: ${link}. Happy to adjust anything.`);
  }
  return n;
}

/** Expire stale drafts' validity silently (no message) so the list stays tidy. */
export async function expireOldQuotes(deps: Deps, b: Business, today: string) {
  await deps.db.update(quotes).set({ status: "expired" }).where(and(eq(quotes.businessId, b.id), inArray(quotes.status, ["sent", "viewed"]), lt(quotes.validUntil, today)));
}

/** AI drafts 1–3 options from the request and the catalog prices. Always saved as a draft for the owner to check. */
export async function draftQuoteWithAi(deps: Deps, b: Business, q: Quote) {
  if (q.status === "accepted") throw new HttpError(400, "This quote was accepted.", "quote_accepted");
  const { ai } = await useAi(deps, b);
  const catalog = await deps.db.select({ id: services.id, name: services.name, description: services.description, careType: services.careType, price: services.price, isAddon: services.isAddon })
    .from(services).where(and(eq(services.businessId, b.id), eq(services.active, true), inArray(services.careType, ["event", "rental"]))).orderBy(asc(services.sort)).limit(60);
  if (!catalog.length) throw new HttpError(400, "Add items to your catalog first, so the draft uses your prices.", "no_catalog");
  const res = await ai.create({
    speed: "fast",
    max_tokens: 1500,
    system: [
      `You price jobs for ${b.name}, a small event decor business. Build 2–3 options (good, better, best) for the customer's request using ONLY items from the catalog, at the catalog price.`,
      "Use quantity for repeats. Rentals are per day. Never invent items or discounts. If the request is unclear, make sensible options and say what you assumed in the description.",
      'Reply with JSON only: {"options":[{"name":"","description":"","lines":[{"serviceId":"","quantity":1}]}]}',
    ].join("\n"),
    messages: [{ role: "user", content: JSON.stringify({
      request: { title: q.title, eventDate: q.eventDate, venue: q.venue, details: q.details, message: q.message },
      catalog: catalog.map((s) => ({ serviceId: s.id, name: s.name, description: s.description, price: `$${(s.price.medium / 100).toFixed(2)}${s.careType === "rental" ? " per day" : ""}`, addOn: s.isAddon })),
    }) }],
  });
  const text = res.content.filter((x) => x.type === "text").map((x) => (x as { text: string }).text).join("");
  let parsed: { options?: { name?: string; description?: string; lines?: { serviceId?: string; quantity?: number }[] }[] };
  try { parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch { throw new HttpError(502, "The AI's draft didn't come back right. Try again.", "ai_bad_reply"); }
  const options: OptionInput[] = (parsed.options ?? []).slice(0, 3).map((o, i) => ({
    name: (o.name || `Option ${i + 1}`).slice(0, 80),
    description: (o.description ?? "").slice(0, 500),
    // Prices always come from the catalog, never from the model.
    lines: (o.lines ?? []).flatMap((l) => { const s = catalog.find((x) => x.id === l.serviceId); return s ? [{ serviceId: s.id, name: s.name, unitPrice: s.price.medium, quantity: Math.max(1, Math.min(500, Math.round(l.quantity ?? 1))) }] : []; }),
  })).filter((o) => o.lines.length);
  if (!options.length) throw new HttpError(502, "The AI couldn't build options from your catalog. Add items or write it by hand.", "ai_empty");
  await setOptions(deps, b, q, options);
  await deps.db.update(quotes).set({ aiDrafted: true, updatedAt: new Date() }).where(eq(quotes.id, q.id));
  return options;
}
