import { cancellationFee, daysBetween, isSlotFree, platformFee, quote, zonedToUtc, type PetSize } from "@furwell/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointmentItems, appointments, clients, payments, pets } from "../db/schema.ts";
import { newRef } from "../lib/crypto.ts";
import { checkPromo, claimPromo } from "./promos.ts";
import { HttpError, notFound, pgConflict } from "../lib/http.ts";
import { cancelTakedowns, eventSettingsOf } from "./events.ts";
import { boardingUnits, daycareBooked, eligibleStaffIds, groomingSlots, loadServices, staffInputs, toPriced } from "./availability.ts";

export type Appointment = typeof appointments.$inferSelect;

export interface BookingInput {
  careType: "grooming" | "boarding" | "daycare";
  clientId: string;
  promoCode?: string;
  petIds: string[];
  serviceIds: string[];
  /** Grooming */
  start?: string;
  staffId?: string | null;
  /** Boarding: checkIn + checkOut. Daycare: checkIn only. */
  checkIn?: string;
  checkOut?: string;
  unitId?: string | null;
  notes?: string;
  source: "marketplace" | "booking_link" | "staff";
  /** Staff bookings can skip online-only rules (lead time, booking window, unbookable services). */
  createdByUserId?: string;
  /** Customer wants to pay online now (creates a PaymentIntent on the business's Connect account). */
  payOnline?: boolean;
}

const isPublic = (i: BookingInput) => i.source !== "staff";

async function loadPets(deps: Deps, businessId: string, clientId: string, ids: string[]) {
  if (!ids.length) throw new HttpError(400, "Choose at least one pet.", "no_pets");
  const rows = await deps.db.select().from(pets).where(and(eq(pets.businessId, businessId), eq(pets.clientId, clientId), inArray(pets.id, ids)));
  if (rows.length !== new Set(ids).size) throw new HttpError(400, "One of those pets isn't on this client's profile.", "bad_pet");
  return rows;
}

export async function createBooking(deps: Deps, b: Business, input: BookingInput) {
  const now = deps.now?.() ?? new Date();
  const client = await deps.db.query.clients.findFirst({ where: and(eq(clients.id, input.clientId), eq(clients.businessId, b.id)) });
  if (!client) throw notFound("Client");
  if (!b.careTypes.includes(input.careType)) throw new HttpError(400, `${b.name} doesn't offer ${input.careType}.`, "care_type_unavailable");
  const petRows = await loadPets(deps, b.id, client.id, input.petIds);
  const svcRows = await loadServices(deps, b.id, input.serviceIds, input.careType, isPublic(input));
  const sizes = petRows.map((p) => p.size as PetSize);

  let values: Partial<typeof appointments.$inferInsert> = {};
  let quantity = 1;

  if (input.careType === "grooming") {
    if (!input.start || Number.isNaN(Date.parse(input.start))) throw new HttpError(400, "Choose a start time.", "no_start");
    const qt = quote(petRows.map((p) => ({ id: p.id, name: p.name, size: p.size })), svcRows.map(toPriced));
    const buffer = Math.max(0, ...svcRows.map((s) => s.bufferMin));
    const start = new Date(input.start);
    let staffId = input.staffId ?? null;
    const eligible = await eligibleStaffIds(deps, b.id, input.serviceIds, isPublic(input));
    if (staffId && !eligible.includes(staffId)) throw new HttpError(400, "That groomer doesn't do this service.", "staff_ineligible");
    const candidates = staffId ? [staffId] : eligible;
    const inputs = await staffInputs(deps, candidates, new Date(start.getTime() - 86_400_000), new Date(start.getTime() + 2 * 86_400_000));
    const common = {
      tz: b.timezone,
      durationMin: qt.durationMin,
      bufferAfterMin: buffer,
      staff: inputs,
      now,
      minLeadMin: isPublic(input) ? b.settings.minLeadMin : 0,
      maxAdvanceDays: isPublic(input) ? b.settings.maxAdvanceDays : undefined,
      start: start.toISOString(),
    };
    if (!staffId) {
      // "Anyone": take the least-loaded groomer free at that minute.
      const local = await groomingSlots(deps, b, {
        date: new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(start),
        serviceIds: input.serviceIds,
        sizes,
        publicOnly: isPublic(input),
      });
      staffId = local.slots.find((s) => s.start === start.toISOString())?.suggestedStaffId ?? null;
      if (!staffId) throw new HttpError(409, "That time was just taken. Pick another one.", "slot_taken");
    } else if (!isSlotFree({ ...common, staffId })) {
      throw new HttpError(409, "That time isn't available. Pick another one.", "slot_taken");
    }
    const end = new Date(start.getTime() + qt.durationMin * 60_000);
    values = { staffId, startsAt: start, endsAt: end, heldUntil: new Date(end.getTime() + buffer * 60_000) };
  } else if (input.careType === "boarding") {
    if (!input.checkIn || !input.checkOut) throw new HttpError(400, "Choose check-in and check-out dates.", "no_dates");
    quantity = daysBetween(input.checkIn, input.checkOut);
    if (quantity < 1) throw new HttpError(400, "Check-out must be after check-in.", "bad_dates");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(now);
    if (isPublic(input) && input.checkIn < today) throw new HttpError(400, "Check-in can't be in the past.", "bad_dates");
    const free = await boardingUnits(deps, b, { checkIn: input.checkIn, checkOut: input.checkOut, sizes });
    const unit = input.unitId ? free.find((u) => u.id === input.unitId) : free[0];
    if (!unit) throw new HttpError(409, input.unitId ? "That room isn't free for those dates." : "We're fully booked for those dates.", "no_vacancy");
    values = {
      unitId: unit.id,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      startsAt: zonedToUtc(input.checkIn, b.settings.boardingCheckInMin, b.timezone),
      endsAt: zonedToUtc(input.checkOut, b.settings.boardingCheckOutMin, b.timezone),
    };
  } else {
    if (!input.checkIn) throw new HttpError(400, "Choose a day.", "no_dates");
    values = { checkIn: input.checkIn };
  }

  const qt = quote(petRows.map((p) => ({ id: p.id, name: p.name, size: p.size })), svcRows.map(toPriced), { quantity });
  const promo = input.promoCode ? await checkPromo(deps, b, input.promoCode, client.id, qt.lines.map((l) => ({ serviceId: l.serviceId, amount: l.amount }))) : null;
  const subtotal = qt.subtotal - (promo?.discount ?? 0);
  const fee = input.source === "marketplace" ? platformFee(subtotal, deps.config.marketplaceFee) : 0;
  const deposit = Math.round((subtotal * b.settings.depositPct) / 100);
  const status = isPublic(input) && !b.settings.autoConfirm ? "requested" : "confirmed";

  try {
    const appt = await deps.db.transaction(async (tx) => {
      if (input.careType === "daycare") {
        // Serialize daycare bookings per business+day so capacity can't be oversold.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${b.id}:${input.checkIn}`}))`);
        const booked = await daycareBooked({ ...deps, db: tx as unknown as Deps["db"] }, b.id, input.checkIn!);
        if (booked + petRows.length > b.settings.daycareCapacity) throw new HttpError(409, "Daycare is full that day.", "no_vacancy");
      }
      if (promo) await claimPromo(tx as unknown as Deps["db"], promo.promo.id);
      const [row] = await tx
        .insert(appointments)
        .values({
          ref: newRef(),
          businessId: b.id,
          clientId: client.id,
          careType: input.careType,
          status,
          source: input.source,
          petCount: petRows.length,
          subtotal,
          promoCode: promo?.promo.code ?? null,
          promoDiscount: promo?.discount ?? 0,
          platformFee: fee,
          depositDue: deposit,
          customerNotes: isPublic(input) ? (input.notes ?? "") : "",
          staffNotes: isPublic(input) ? "" : (input.notes ?? ""),
          createdByUserId: input.createdByUserId,
          ...values,
        })
        .returning();
      await tx.insert(appointmentItems).values(
        qt.lines.map((l) => ({
          appointmentId: row!.id,
          petId: l.petId,
          serviceId: l.serviceId,
          name: l.name,
          unitPrice: l.unitPrice,
          quantity: l.quantity,
          amount: l.amount,
          durationMin: l.durationMin,
        })),
      );
      return row!;
    });

    let payment: { clientSecret: string; amount: number } | null = null;
    if (input.payOnline) payment = await startOnlinePayment(deps, b, appt);
    return { appointment: appt, lines: qt.lines, payment };
  } catch (e) {
    throw pgConflict(e) ?? e;
  }
}

/** Creates a PaymentIntent for the deposit (or the full amount) on the business's Connect account. */
export async function startOnlinePayment(deps: Deps, b: Business, appt: Appointment) {
  if (!b.stripeAccountId || !b.chargesEnabled) throw new HttpError(400, `${b.name} isn't set up to take online payments yet.`, "payments_not_ready");
  const amount = (appt.depositDue || appt.subtotal) - appt.amountPaid;
  if (amount <= 0) throw new HttpError(400, "Nothing left to pay.", "nothing_due");
  const pi = await deps.payments.createPaymentIntent({
    amount,
    currency: "usd",
    destination: b.stripeAccountId,
    applicationFee: Math.min(appt.platformFee, amount) + (await (await import("./usage.ts")).planCardFee(deps, b, amount)),
    description: `${b.name} · ${appt.ref}`,
    metadata: { appointmentId: appt.id, businessId: b.id, ref: appt.ref },
  });
  await deps.db.update(appointments).set({ stripePaymentIntentId: pi.id, updatedAt: new Date() }).where(eq(appointments.id, appt.id));
  return { clientSecret: pi.clientSecret, amount };
}

/** Called after PaymentSheet completes (and by the webhook). Idempotent. */
export async function recordPayment(deps: Deps, appointmentId: string) {
  const appt = await deps.db.query.appointments.findFirst({ where: eq(appointments.id, appointmentId) });
  if (!appt?.stripePaymentIntentId) throw notFound("Payment");
  const pi = await deps.payments.retrievePaymentIntent(appt.stripePaymentIntentId);
  if (pi.metadata.appointmentId !== appt.id) throw new HttpError(400, "Payment doesn't match this booking.", "payment_mismatch");
  if (pi.status !== "succeeded") return appt;
  const already = await deps.db.query.payments.findFirst({ where: eq(payments.stripeId, pi.id) });
  if (already) return appt;
  const paid = appt.amountPaid + pi.amount;
  const [updated] = await deps.db
    .update(appointments)
    .set({ amountPaid: paid, paymentStatus: paid >= appt.subtotal ? "paid" : "deposit_paid", updatedAt: new Date() })
    .where(eq(appointments.id, appt.id))
    .returning();
  await deps.db.insert(payments).values({
    businessId: appt.businessId,
    appointmentId: appt.id,
    kind: appt.depositDue && pi.amount <= appt.depositDue ? "deposit" : "charge",
    amount: pi.amount,
    platformFee: Math.min(appt.platformFee, pi.amount),
    stripeId: pi.id,
    status: "succeeded",
  });
  return updated!;
}

const ACTIVE = ["requested", "confirmed", "checked_in", "in_progress", "ready"] as const;

/** Allowed status moves. Front desk drives the day: confirm → check in → in progress → ready → completed. */
export const TRANSITIONS: Record<Appointment["status"], Appointment["status"][]> = {
  requested: ["confirmed", "cancelled"],
  confirmed: ["checked_in", "no_show", "cancelled", "skipped"],
  checked_in: ["in_progress", "ready", "completed", "cancelled"],
  in_progress: ["ready", "completed"],
  ready: ["completed"],
  completed: [],
  cancelled: [],
  no_show: [],
  skipped: [],
};
/** Yard visits have no check-in: the tech starts and finishes on site. */
const SCOOP_EXTRA: Partial<Record<Appointment["status"], Appointment["status"][]>> = { confirmed: ["in_progress", "completed"] };
export const canMove = (a: Pick<Appointment, "status" | "careType">, next: Appointment["status"]) =>
  TRANSITIONS[a.status].includes(next) || (a.careType === "scoop" && !!SCOOP_EXTRA[a.status]?.includes(next));

export async function setStatus(deps: Deps, b: Business, appt: Appointment, next: Appointment["status"]) {
  if (next === "cancelled") throw new HttpError(400, "Use the cancel endpoint.", "use_cancel");
  if (!canMove(appt, next)) throw new HttpError(409, `Can't move from ${appt.status} to ${next}.`, "bad_transition");
  const [row] = await deps.db.update(appointments).set({ status: next, updatedAt: deps.now?.() ?? new Date(), ...(next === "completed" ? { completedAt: deps.now?.() ?? new Date() } : {}) }).where(eq(appointments.id, appt.id)).returning();
  if (next === "no_show") await (await import("./checkout.ts")).chargeNoShow(deps, b, row!);
  return row!;
}

export async function cancelBooking(deps: Deps, b: Business, appt: Appointment, by: "customer" | "business", reason = "") {
  if (!(ACTIVE as readonly string[]).includes(appt.status)) throw new HttpError(409, "This booking can't be cancelled.", "not_cancellable");
  const now = deps.now?.() ?? new Date();
  // Businesses cancelling never charge the customer.
  const fee =
    by === "customer" && appt.startsAt
      ? cancellationFee(appt.subtotal, appt.startsAt.toISOString(), now, { windowHours: b.settings.cancelWindowHours, pct: b.settings.cancelFeePct })
      : 0;
  // Event jobs: a non-refundable deposit stays with the business when the customer cancels.
  const keepDeposit = by === "customer" && appt.careType === "event" && eventSettingsOf(b).nonRefundableDeposit ? Math.min(appt.depositDue, appt.amountPaid) : 0;
  const kept = Math.max(Math.min(fee, appt.amountPaid), keepDeposit);
  const refundAmount = appt.amountPaid - kept;
  if (refundAmount > 0 && appt.stripePaymentIntentId) {
    const r = await deps.payments.refund(appt.stripePaymentIntentId, refundAmount);
    await deps.db.insert(payments).values({ businessId: b.id, appointmentId: appt.id, kind: "refund", amount: -refundAmount, stripeId: r.id, status: "succeeded" });
  }
  const [row] = await deps.db
    .update(appointments)
    .set({
      status: "cancelled",
      cancelledAt: now,
      cancelReason: `${by}: ${reason}`.slice(0, 500),
      cancellationFee: fee,
      amountPaid: kept,
      paymentStatus: refundAmount > 0 ? (kept > 0 ? "partially_refunded" : "refunded") : appt.paymentStatus,
      updatedAt: now,
    })
    .where(eq(appointments.id, appt.id))
    .returning();
  if (appt.careType === "grooming" && appt.startsAt) {
    const { offerOpening } = await import("./waitlist.ts");
    const { zonedParts } = await import("@furwell/core");
    const local = zonedParts(appt.startsAt, b.timezone);
    await offerOpening(deps, b, local.date, local.minutes).catch((e) => console.error("[waitlist]", e));
  }
  if (appt.careType === "event" && !appt.parentId) await cancelTakedowns(deps, appt.id);
  return row!;
}

export async function rescheduleGrooming(deps: Deps, b: Business, appt: Appointment, start: string, staffId: string | null, publicOnly: boolean) {
  if (appt.careType !== "grooming") throw new HttpError(400, "Only grooming visits can move to a new time here.", "not_grooming");
  if (!(ACTIVE as readonly string[]).includes(appt.status)) throw new HttpError(409, "This booking can't be changed.", "not_changeable");
  const items = await deps.db.select().from(appointmentItems).where(eq(appointmentItems.appointmentId, appt.id));
  const duration = items.reduce((a, i) => a + i.durationMin, 0);
  const buffer = Math.max(0, (appt.heldUntil!.getTime() - appt.endsAt!.getTime()) / 60_000);
  const sid = staffId ?? appt.staffId!;
  const s = new Date(start);
  const inputs = await staffInputs(deps, [sid], new Date(s.getTime() - 86_400_000), new Date(s.getTime() + 2 * 86_400_000), appt.id);
  const ok = isSlotFree({
    tz: b.timezone,
    durationMin: duration,
    bufferAfterMin: buffer,
    staff: inputs,
    staffId: sid,
    start: s.toISOString(),
    now: deps.now?.() ?? new Date(),
    minLeadMin: publicOnly ? b.settings.minLeadMin : 0,
  });
  if (!ok) throw new HttpError(409, "That time isn't available. Pick another one.", "slot_taken");
  const end = new Date(s.getTime() + duration * 60_000);
  try {
    const [row] = await deps.db
      .update(appointments)
      .set({ staffId: sid, startsAt: s, endsAt: end, heldUntil: new Date(end.getTime() + buffer * 60_000), updatedAt: new Date() })
      .where(eq(appointments.id, appt.id))
      .returning();
    return row!;
  } catch (e) {
    throw pgConflict(e) ?? e;
  }
}
