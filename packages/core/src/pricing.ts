import type { PetSize } from "./scheduling.ts";

export type CareType = "grooming" | "boarding" | "daycare" | "scoop" | "rental" | "event";

/** Amounts are integer cents everywhere. */
export interface PricedService {
  id: string;
  name: string;
  careType: CareType;
  /** Grooming: minutes per size. Boarding/daycare: unused (0). */
  durationMin: Record<PetSize, number>;
  /** Grooming: per visit. Boarding: per night. Daycare: per day. */
  price: Record<PetSize, number>;
}

export interface QuotePet {
  id: string;
  name: string;
  size: PetSize;
}

export interface QuoteLine {
  petId: string;
  petName: string;
  serviceId: string;
  name: string;
  unitPrice: number;
  quantity: number; // 1 for grooming, nights for boarding, days for daycare
  amount: number;
  durationMin: number;
}

export interface Quote {
  lines: QuoteLine[];
  subtotal: number;
  durationMin: number;
}

export function quote(pets: QuotePet[], services: PricedService[], opts: { quantity?: number } = {}): Quote {
  const qty = Math.max(1, opts.quantity ?? 1);
  const lines: QuoteLine[] = [];
  for (const p of pets) {
    for (const s of services) {
      const unit = s.price[p.size];
      lines.push({
        petId: p.id,
        petName: p.name,
        serviceId: s.id,
        name: s.name,
        unitPrice: unit,
        quantity: s.careType === "grooming" ? 1 : qty,
        amount: unit * (s.careType === "grooming" ? 1 : qty),
        durationMin: s.careType === "grooming" ? s.durationMin[p.size] : 0,
      });
    }
  }
  return {
    lines,
    subtotal: lines.reduce((a, l) => a + l.amount, 0),
    durationMin: lines.reduce((a, l) => a + l.durationMin, 0),
  };
}

/** Platform fee in cents for a marketplace booking: percentage plus fixed, capped at the amount. */
export function platformFee(amount: number, cfg: { pct: number; fixed: number }) {
  return Math.min(amount, Math.round((amount * cfg.pct) / 100) + cfg.fixed);
}

/** Late-cancellation / no-show fee in cents. */
export function cancellationFee(amount: number, startIso: string, now: Date, policy: { windowHours: number; pct: number }) {
  const hours = (Date.parse(startIso) - now.getTime()) / 3_600_000;
  return hours < policy.windowHours ? Math.round((amount * policy.pct) / 100) : 0;
}
