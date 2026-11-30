import type { Dog, Service } from "./types";

export const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export function duration(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} mins`;
  const hs = `${h} hr${h > 1 ? "s" : ""}`;
  return m ? `${hs} ${m} mins` : hs;
}

export function timeLabel(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const ampm = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

export const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();

export function dateFromISO(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function isoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WD_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MO_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Hand-rolled formatting so output is identical on Hermes, iOS, Android and web. */
export const fmt = {
  weekdayShort: (d: Date) => WD[d.getDay()],
  monthShort: (d: Date) => MO[d.getMonth()],
  long: (d: Date) => `${WD_LONG[d.getDay()]}, ${d.getDate()} ${MO_LONG[d.getMonth()]}`,
  heading: (d: Date) => `${WD[d.getDay()]}, ${d.getDate()} ${MO[d.getMonth()]} ${d.getFullYear()}`,
  short: (d: Date) => `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}`,
  monthYear: (d: Date) => `${MO_LONG[d.getMonth()]} ${d.getFullYear()}`,
  weekdayLetters: WD,
};

export function listNames(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

export interface LineItem {
  dogId: string;
  dogName: string;
  serviceId: string;
  name: string;
  price: number;
  durationMin: number;
}

export function lineItems(dogs: Dog[], serviceIds: string[], services: Service[]): LineItem[] {
  const items: LineItem[] = [];
  for (const dog of dogs) {
    for (const id of serviceIds) {
      const s = services.find((x) => x.id === id);
      if (!s) continue;
      items.push({
        dogId: dog.id,
        dogName: dog.name,
        serviceId: s.id,
        name: s.name,
        price: s.price[dog.size],
        durationMin: s.durationMin[dog.size],
      });
    }
  }
  return items;
}

export function totals(items: LineItem[]) {
  return {
    price: items.reduce((a, b) => a + b.price, 0),
    durationMin: items.reduce((a, b) => a + b.durationMin, 0),
  };
}

export function daysUntilLabel(iso: string) {
  const n = Math.round((startOfDay(new Date(iso)).getTime() - startOfDay().getTime()) / 86400000);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n < 0) return `${-n} days ago`;
  return `In ${n} days`;
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export function cardBrand(number: string) {
  const n = number.replace(/\D/g, "");
  if (/^4/.test(n)) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(n)) return "Mastercard";
  if (/^3[47]/.test(n)) return "Amex";
  if (/^6/.test(n)) return "Discover";
  return "Card";
}
