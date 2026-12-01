import { zonedParts } from "@furwell/core";
import { and, asc, eq, gte, inArray, lte, lt } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { clients, pets, settingsOf, waitlistEntries } from "../db/schema.ts";
import { groomingSlots } from "./availability.ts";
import { createBooking } from "./booking.ts";
import { sendToClient } from "./messaging.ts";
import { notifyStaff } from "./push.ts";

type Entry = typeof waitlistEntries.$inferSelect;
const fmt = (iso: string, tz: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Open slots on `date` that fit this entry (its services, pet sizes, groomer, part of day). */
async function fits(deps: Deps, b: Business, e: Entry, date: string) {
  const sizes = (await deps.db.select({ size: pets.size }).from(pets).where(inArray(pets.id, e.petIds))).map((x) => x.size);
  const { slots } = await groomingSlots(deps, b, { date, serviceIds: e.serviceIds, sizes, staffId: e.staffId ?? undefined, publicOnly: true });
  return slots.filter((s) => e.partOfDay === "any" || (e.partOfDay === "morning" ? s.minutes < 720 : s.minutes >= 720)).filter((s) => !e.declined.includes(s.start));
}

/**
 * A grooming visit freed up: offer it to waitlisted clients in sign-up order. The first whose request fits gets a
 * text with a time and N minutes to reply YES. Only one live offer per entry; others keep waiting.
 */
export async function offerOpening(deps: Deps, b: Business, date: string, near?: number) {
  const now = deps.now?.() ?? new Date();
  const waiting = await deps.db.select().from(waitlistEntries).where(and(eq(waitlistEntries.businessId, b.id), eq(waitlistEntries.status, "waiting"), lte(waitlistEntries.dateFrom, date), gte(waitlistEntries.dateTo, date))).orderBy(asc(waitlistEntries.createdAt));
  for (const e of waiting) {
    const options = await fits(deps, b, e, date);
    if (!options.length) continue;
    const pick = near == null ? options[0]! : [...options].sort((x, y) => Math.abs(x.minutes - near) - Math.abs(y.minutes - near))[0]!;
    const mins = settingsOf(b).waitlistOfferMinutes;
    const [row] = await deps.db.update(waitlistEntries).set({ status: "offered", offer: { start: pick.start, staffId: pick.suggestedStaffId }, offerExpiresAt: new Date(now.getTime() + mins * 60_000) }).where(and(eq(waitlistEntries.id, e.id), eq(waitlistEntries.status, "waiting"))).returning();
    if (!row) continue;
    const cl = await deps.db.query.clients.findFirst({ where: eq(clients.id, e.clientId) });
    if (cl) await sendToClient(deps, b, cl, `${b.name}: an opening came up on ${fmt(pick.start, b.timezone)}! Reply YES within ${mins} minutes to take it.`, { source: "waitlist", subject: "An opening came up" });
    return row;
  }
  return null;
}

/** Customer said YES (text, app or link): book the offered time if it's still open. */
export async function acceptOffer(deps: Deps, b: Business, e: Entry) {
  const now = deps.now?.() ?? new Date();
  if (e.status !== "offered" || !e.offer || (e.offerExpiresAt && e.offerExpiresAt < now)) return { ok: false as const, reason: "That offer has expired." };
  try {
    const r = await createBooking(deps, b, { careType: "grooming", clientId: e.clientId, petIds: e.petIds, serviceIds: e.serviceIds, start: e.offer.start, staffId: e.offer.staffId, source: "booking_link", notes: "Booked from the waitlist" });
    await deps.db.update(waitlistEntries).set({ status: "booked", appointmentId: r.appointment.id }).where(eq(waitlistEntries.id, e.id));
    await notifyStaff(deps, b.id, "Waitlist booking", `Opening on ${fmt(e.offer.start, b.timezone)} was taken from the waitlist.`, { staffId: e.offer.staffId, data: { appointmentId: r.appointment.id } }).catch(() => 0);
    return { ok: true as const, appointment: r.appointment };
  } catch {
    // Taken in the meantime: back to waiting, and try the next opening for them.
    await deps.db.update(waitlistEntries).set({ status: "waiting", offer: null, offerExpiresAt: null, declined: [...e.declined, e.offer.start] }).where(eq(waitlistEntries.id, e.id));
    return { ok: false as const, reason: "Sorry, that time was just taken. You're still on the waitlist." };
  }
}

/** Offers nobody answered go back to waiting (that time is skipped for them) and the opening moves to the next person. */
export async function expireOffers(deps: Deps, b: Business) {
  const now = deps.now?.() ?? new Date();
  const stale = await deps.db.select().from(waitlistEntries).where(and(eq(waitlistEntries.businessId, b.id), eq(waitlistEntries.status, "offered"), lt(waitlistEntries.offerExpiresAt, now)));
  for (const e of stale) {
    await deps.db.update(waitlistEntries).set({ status: "waiting", offer: null, offerExpiresAt: null, declined: [...e.declined, e.offer!.start] }).where(eq(waitlistEntries.id, e.id));
    await offerOpening(deps, b, zonedParts(new Date(e.offer!.start), b.timezone).date, zonedParts(new Date(e.offer!.start), b.timezone).minutes);
  }
  // Requests whose window has passed are closed.
  await deps.db.update(waitlistEntries).set({ status: "expired" }).where(and(eq(waitlistEntries.businessId, b.id), eq(waitlistEntries.status, "waiting"), lt(waitlistEntries.dateTo, zonedParts(now, b.timezone).date)));
  return stale.length;
}

/** Inbound "YES" from a client with a live offer. Returns true when it was handled here. */
export async function handleWaitlistReply(deps: Deps, r: { message: { body: string }; client: { id: string }; business: Business }) {
  if (!/^\s*(yes|y|yep|yeah|ok|book it)\s*[.!]*\s*$/i.test(r.message.body)) return false;
  const e = await deps.db.query.waitlistEntries.findFirst({ where: and(eq(waitlistEntries.clientId, r.client.id), eq(waitlistEntries.status, "offered")) });
  if (!e) return false;
  const res = await acceptOffer(deps, r.business, e);
  const cl = await deps.db.query.clients.findFirst({ where: eq(clients.id, r.client.id) });
  if (cl) await sendToClient(deps, r.business, cl, res.ok ? `You're booked for ${fmt(res.appointment.startsAt!.toISOString(), r.business.timezone)}. See you then!` : res.reason, { source: "waitlist" });
  return true;
}

