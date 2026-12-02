/**
 * Party rentals: items the business owns a set number of, booked for a date range (both days included),
 * delivered to the party address and picked up after. Prices are per item per day, in cents.
 */
import { daysBetween } from "./time.ts";

export interface RentalSettings {
  /** Flat delivery charge, cents. */
  deliveryBase: number;
  /** Miles included in the flat charge. */
  deliveryFreeMiles: number;
  /** Cents per mile past the free miles. */
  deliveryPerMile: number;
  /** Farthest the business delivers, miles. 0 = no limit. */
  deliveryMaxMiles: number;
  /** Optional damage waiver the customer can add, % of the rental total. 0 = not offered. */
  damageWaiverPct: number;
  /** Local minutes: earliest setup and when pickup starts. */
  setupFromMin: number;
  pickupFromMin: number;
}

export const DEFAULT_RENTAL_SETTINGS: RentalSettings = {
  deliveryBase: 0,
  deliveryFreeMiles: 10,
  deliveryPerMile: 300,
  deliveryMaxMiles: 40,
  damageWaiverPct: 10,
  setupFromMin: 8 * 60,
  pickupFromMin: 18 * 60,
};

/** Days billed for a rental from `from` to `to`, both included. Same day = 1. */
export const rentalDays = (from: string, to: string) => daysBetween(from, to) + 1;

/** Two rentals clash when their date ranges (both ends included) share a day. */
export const rangesOverlap = (a: { from: string; to: string }, b: { from: string; to: string }) => a.from <= b.to && b.from <= a.to;

export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 3958.8;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Delivery fee for a distance, or null when it's farther than the business goes. */
export function deliveryFee(miles: number, s: RentalSettings): number | null {
  if (s.deliveryMaxMiles > 0 && miles > s.deliveryMaxMiles) return null;
  return s.deliveryBase + Math.ceil(Math.max(0, miles - s.deliveryFreeMiles)) * s.deliveryPerMile;
}

export interface RentalLine {
  serviceId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  days: number;
  amount: number;
}

/** Price of a rental: item lines, delivery and the optional damage waiver. */
export function rentalQuote(
  items: { serviceId: string; name: string; price: number; quantity: number }[],
  opts: { from: string; to: string; delivery: number; waiver: boolean; settings: RentalSettings },
) {
  const days = rentalDays(opts.from, opts.to);
  const lines: RentalLine[] = items.map((i) => ({ serviceId: i.serviceId, name: i.name, unitPrice: i.price, quantity: i.quantity, days, amount: i.price * i.quantity * days }));
  const rental = lines.reduce((a, l) => a + l.amount, 0);
  const waiver = opts.waiver && opts.settings.damageWaiverPct > 0 ? Math.round((rental * opts.settings.damageWaiverPct) / 100) : 0;
  return { days, lines, rental, delivery: opts.delivery, waiver, total: rental + opts.delivery + waiver };
}
