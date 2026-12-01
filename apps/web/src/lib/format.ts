export const money = (cents: number) => `${cents < 0 ? "−" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const centsFromInput = (s: string) => Math.round(Number(s || 0) * 100);
export const dollarsForInput = (c: number) => (c / 100).toString();

export const timeIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
export const dateIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));
export const todayIn = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
export const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
export const minLabel = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${m >= 720 ? "pm" : "am"}`;
export const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return (h ?? 0) * 60 + (m ?? 0); };
export const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const STATUS_LABEL: Record<string, string> = {
  requested: "Requested", confirmed: "Confirmed", checked_in: "Checked in", in_progress: "In progress", ready: "Ready for pickup", completed: "Completed", cancelled: "Cancelled", no_show: "No-show", skipped: "Skipped",
};
export const SIZES = ["small", "medium", "large", "giant"] as const;

export const FREQ_LABEL: Record<string, string> = { once: "One time", weekly: "Weekly", biweekly: "Every other week", twice_weekly: "Twice a week", every_4_weeks: "Every 4 weeks", monthly: "Monthly" };
export const DOG_LABEL: Record<string, string> = { small: "1 dog", medium: "2 dogs", large: "3 dogs", giant: "4 dogs" };
export const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Same rule as the API: tiers are 1–4 dogs; each dog past 4 adds the 3→4 difference. */
export const scoopPrice = (p: Record<string, number>, dogs: number) => (dogs <= 4 ? p[["small", "medium", "large", "giant"][Math.max(1, dogs) - 1]!]! : p.giant! + (dogs - 4) * Math.max(0, p.giant! - p.large!));
