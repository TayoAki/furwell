import { secure } from "@/services/storage";

/**
 * Business mode talks to the Furwell API directly (apps/api), separate from the
 * customer side's demo/live API. Set EXPO_PUBLIC_FURWELL_API_URL to point at your own deploy.
 */
export const FURWELL_API = (process.env.EXPO_PUBLIC_FURWELL_API_URL ?? "https://api-production-0cac27ea.up.railway.app").replace(/\/+$/, "");
const TOKEN_KEY = "furwell-pro-token";

let token: string | null = null;
export const proToken = {
  async load() { token = await secure.get(TOKEN_KEY); return token; },
  async set(t: string) { token = t; await secure.set(TOKEN_KEY, t); },
  async clear() { token = null; await secure.remove(TOKEN_KEY); },
  get: () => token,
};

export class ProApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

export async function pro<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${FURWELL_API}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ProApiError("Can't reach Furwell. Check your connection and try again.", 0, "network");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ProApiError(data.message ?? "Something went wrong. Try again.", res.status, data.code);
  return data as T;
}

/** Presign → PUT straight to the bucket → return the permanent file URL. */
export async function uploadPhoto(businessId: string, uri: string, mimeType: string | undefined, purpose: "pet_photo" | "report_card" = "pet_photo") {
  const blob = await (await fetch(uri)).blob();
  const contentType = mimeType && /^image\/(jpeg|png|webp|heic)$/.test(mimeType) ? mimeType : "image/jpeg";
  const signed = await pro<{ uploadUrl: string; headers: Record<string, string>; fileUrl: string }>("POST", `/businesses/${businessId}/uploads`, { purpose, contentType, size: blob.size });
  const put = await fetch(signed.uploadUrl, { method: "PUT", headers: signed.headers, body: blob });
  if (!put.ok) throw new ProApiError("The photo didn't upload. Try again.", put.status, "upload_failed");
  return signed.fileUrl;
}

export const proError = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/* ---------- time in the business's timezone ---------- */
export const todayIn = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
export const timeIn = (iso: string, tz: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
export const addDays = (d: string, n: number) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
export const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
export const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

export const STATUS: Record<string, { label: string; next?: { to: string; label: string } }> = {
  requested: { label: "Requested", next: { to: "confirmed", label: "Approve" } },
  confirmed: { label: "Confirmed", next: { to: "checked_in", label: "Check in" } },
  checked_in: { label: "Checked in", next: { to: "in_progress", label: "Start" } },
  in_progress: { label: "In progress", next: { to: "ready", label: "Ready for pickup" } },
  ready: { label: "Ready", next: { to: "completed", label: "Complete" } },
  completed: { label: "Completed" },
  cancelled: { label: "Cancelled" },
  no_show: { label: "No-show" },
};
