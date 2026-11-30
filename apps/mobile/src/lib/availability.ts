/**
 * Slot availability. Pure and dependency-free so the example server (server/index.ts)
 * can import this exact file and both sides agree on what's bookable.
 */

export interface BookedBlock {
  groomerId: string;
  start: string; // ISO
  durationMin: number;
}

export interface Hours {
  opensAt: number; // minutes from midnight
  closesAt: number;
  closedWeekdays: number[];
}

export interface SlotQuery {
  date: string; // yyyy-mm-dd (local)
  durationMin: number;
  groomerId: string | null; // null = any groomer
  groomerIds: string[];
  hours: Hours;
  booked: BookedBlock[];
  now?: Date;
  /** Demo realism: pseudo-randomly block some slots and fully book one day. Off for real data. */
  demoBusy?: boolean;
  step?: number;
}

export interface Slot {
  minutes: number;
  groomerId: string; // who takes it
}

function localDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function isClosedDay(dateIso: string, hours: Hours) {
  return hours.closedWeekdays.includes(localDate(dateIso).getDay());
}

function seededBusy(dateIso: string, groomerId: string, minutes: number) {
  const d = localDate(dateIso);
  const seed = d.getDate() * 31 + d.getMonth() * 7 + groomerId.length * 13 + groomerId.charCodeAt(2);
  const h = (seed * 9301 + minutes * 49297) % 233280;
  return h / 233280 < 0.55;
}

export function availableSlots(q: SlotQuery): Slot[] {
  const step = q.step ?? 15;
  const now = q.now ?? new Date();
  const day = localDate(q.date);
  if (isClosedDay(q.date, q.hours)) return [];

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86400000);
  if (diff < 0) return [];
  if (q.demoBusy && diff === 3) return [];

  const groomers = q.groomerId ? [q.groomerId] : q.groomerIds;
  const blocks = q.booked.map((b) => {
    const s = new Date(b.start);
    return { groomerId: b.groomerId, day: s.toDateString(), from: s.getHours() * 60 + s.getMinutes(), to: s.getHours() * 60 + s.getMinutes() + b.durationMin };
  });
  const dayKey = day.toDateString();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const len = Math.max(q.durationMin, step);

  const out: Slot[] = [];
  for (let m = q.hours.opensAt; m + len <= q.hours.closesAt; m += step) {
    if (diff === 0 && m <= nowMin + 60) continue;
    const free = groomers.find((g) => {
      if (q.demoBusy && seededBusy(q.date, g, m)) return false;
      return !blocks.some((b) => b.groomerId === g && b.day === dayKey && m < b.to && m + len > b.from);
    });
    if (free) out.push({ minutes: m, groomerId: free });
  }
  return out;
}
