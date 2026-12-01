import { zonedParts } from "@furwell/core";
import { and, eq, lt, or, isNull, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { appointments, giftCards, promoCodes } from "../db/schema.ts";
import { HttpError } from "../lib/http.ts";

export const normCode = (c: string) => c.trim().toUpperCase().replace(/\s+/g, "");

/**
 * Checks a promo code and works out the discount on the eligible lines.
 * Throws a friendly 400 when the code can't be used. Doesn't count the use; `claimPromo` does, atomically.
 */
export async function checkPromo(deps: Deps, b: Business, code: string, clientId: string | null, lines: { serviceId?: string | null; amount: number }[]) {
  const db = deps.db;
  const p = await db.query.promoCodes.findFirst({ where: and(eq(promoCodes.businessId, b.id), eq(promoCodes.code, normCode(code)), eq(promoCodes.active, true)) });
  const bad = (m: string) => new HttpError(400, m, "bad_promo");
  if (!p) throw bad("That code isn't valid.");
  const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
  if (p.startsOn && today < p.startsOn) throw bad("That code isn't active yet.");
  if (p.endsOn && today > p.endsOn) throw bad("That code has expired.");
  if (p.maxUses != null && p.uses >= p.maxUses) throw bad("That code has been fully used.");
  if (p.firstVisitOnly && clientId) {
    const prior = await db.select({ n: sql<number>`count(*)::int` }).from(appointments).where(and(eq(appointments.clientId, clientId), sql`${appointments.status} not in ('cancelled')`));
    if ((prior[0]?.n ?? 0) > 0) throw bad("That code is for first visits only.");
  }
  const eligible = lines.filter((l) => !p.serviceIds.length || (l.serviceId && p.serviceIds.includes(l.serviceId)));
  const base = eligible.reduce((t, l) => t + l.amount, 0);
  if (!base) throw bad("That code doesn't apply to these services.");
  const discount = p.kind === "percent" ? Math.round((base * Math.min(100, p.value)) / 100) : Math.min(base, p.value);
  return { promo: p, discount };
}

/** Counts one use, refusing if the code ran out in the meantime. Call inside the booking/checkout transaction. */
export async function claimPromo(db: Deps["db"], promoId: string) {
  const r = await db.update(promoCodes).set({ uses: sql`${promoCodes.uses} + 1` }).where(and(eq(promoCodes.id, promoId), or(isNull(promoCodes.maxUses), lt(promoCodes.uses, promoCodes.maxUses)))).returning({ id: promoCodes.id });
  if (!r.length) throw new HttpError(409, "That code has just been fully used.", "bad_promo");
}

const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newGiftCode = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? "-" : "") + ALPHA[crypto.getRandomValues(new Uint32Array(1))[0]! % ALPHA.length]).join("");

/** Codes look like ABCD-EFGH-JKLM; customers may type them without dashes or in lower case. */
export async function findGiftCard(deps: Deps, businessId: string, code: string) {
  const plain = normCode(code).replace(/-/g, "");
  const dashed = plain.replace(/(.{4})(?=.)/g, "$1-");
  return (await deps.db.query.giftCards.findFirst({ where: and(eq(giftCards.businessId, businessId), eq(giftCards.code, dashed)) })) ?? null;
}

/** Takes up to `amount` from an active card's balance, atomically. Returns what was actually taken. */
export async function drawGiftCard(db: Deps["db"], id: string, amount: number) {
  const r = await db.execute<{ taken: number }>(sql`
    with old as (select balance from gift_cards where id = ${id} and status = 'active' for update)
    update gift_cards g set balance = g.balance - least(old.balance, ${amount}) from old where g.id = ${id}
    returning least(old.balance, ${amount})::int as taken`);
  return r.rows[0]?.taken ?? 0;
}
