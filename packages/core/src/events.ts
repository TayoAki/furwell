/**
 * Event jobs (balloon decor and other quote-based work): sold by the day, not by the time slot. A job is quoted,
 * accepted, held with a deposit, installed on the event date in a time window and optionally taken down later.
 * Money is in cents.
 */
import { addDaysIso } from "./time.ts";

export interface EventSettings {
  /** Installs a business can take on one day. 0 = no limit. */
  maxJobsPerDay: number;
  /** Days the business is closed or already full (YYYY-MM-DD). */
  blackoutDates: string[];
  /** Days of notice needed for a new job. */
  leadDays: number;
  /** Keep the deposit when the customer cancels. */
  nonRefundableDeposit: boolean;
  /** Charge (or ask for) the balance this many days before the event. 0 = on the day. */
  balanceDueDays: number;
  /** Quotes expire after this many days. */
  quoteValidDays: number;
  /** Order supplies this many days before the event. */
  materialsLeadDays: number;
}

export const DEFAULT_EVENT_SETTINGS: EventSettings = {
  maxJobsPerDay: 2,
  blackoutDates: [],
  leadDays: 3,
  nonRefundableDeposit: true,
  balanceDueDays: 2,
  quoteValidDays: 14,
  materialsLeadDays: 5,
};

export interface OfferLine {
  name: string;
  quantity: number;
  /** Cents each. */
  unitPrice: number;
  serviceId?: string | null;
  photoUrl?: string | null;
}

/** Totals for one quote option: lines, then a discount, then tax on what's left. */
export function quoteTotals(lines: OfferLine[], opts: { discount?: number; taxPct?: number; depositPct?: number } = {}) {
  const subtotal = lines.reduce((a, l) => a + Math.round(l.unitPrice * l.quantity), 0);
  const discount = Math.min(subtotal, Math.max(0, opts.discount ?? 0));
  const tax = Math.round(((subtotal - discount) * (opts.taxPct ?? 0)) / 100);
  const total = subtotal - discount + tax;
  const deposit = Math.round((total * (opts.depositPct ?? 0)) / 100);
  return { subtotal, discount, tax, total, deposit };
}

/** Is a day open for a new job? Checks notice, blackouts and the per-day limit. */
export function dayOpen(day: string, today: string, booked: number, s: EventSettings): { open: boolean; reason?: "too_soon" | "blackout" | "full" | "past" } {
  if (day < today) return { open: false, reason: "past" };
  if (day < addDaysIso(today, s.leadDays)) return { open: false, reason: "too_soon" };
  if (s.blackoutDates.includes(day)) return { open: false, reason: "blackout" };
  if (s.maxJobsPerDay > 0 && booked >= s.maxJobsPerDay) return { open: false, reason: "full" };
  return { open: true };
}

/** A material in a catalog item's recipe ("11 in balloon, blush", 40). */
export interface Material { item: string; quantity: number }

/** Shopping list: each job's lines × the item's recipe, added up by material. */
export function materialsList(jobs: { lines: OfferLine[] }[], recipes: Map<string, Material[]>) {
  const out = new Map<string, number>();
  for (const j of jobs) for (const l of j.lines) for (const m of (l.serviceId && recipes.get(l.serviceId)) || []) out.set(m.item, (out.get(m.item) ?? 0) + m.quantity * l.quantity);
  return [...out].map(([item, quantity]) => ({ item, quantity })).sort((a, b) => a.item.localeCompare(b.item));
}
