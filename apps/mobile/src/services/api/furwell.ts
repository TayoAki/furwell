import type { Slot } from "@/lib/availability";
import type { Appointment, Catalog, Dog, DogSize, PaymentMethod, User } from "@/lib/types";
import { config } from "../config";
import { ApiError, type Api } from "./types";
import { registerPush } from "../push";

/**
 * Customer app → Furwell API, for one business (EXPO_PUBLIC_FURWELL_BUSINESS = its booking slug).
 * Translates Furwell's shapes (cents, pets, staff) into the app's (dollars, dogs, groomers) so every screen works unchanged.
 */
const BASE = (process.env.EXPO_PUBLIC_FURWELL_API_URL || process.env.EXPO_PUBLIC_API_URL || "https://api-production-0cac27ea.up.railway.app").replace(/\/+$/, "");
const SLUG = config.businessSlug;

async function call<T = any>(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) }, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0, "network");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? "Something went wrong. Try again.", res.status, data.code);
  return data as T;
}

const dollars = (c: number) => Math.round(c) / 100;
const toUser = (u: any): User => ({ id: u.id, email: u.email, name: u.name || u.email.split("@")[0], phone: u.phone ?? undefined });

const toDog = (p: any): Dog => ({
  id: p.id, name: p.name, breed: p.breed ?? "", weightLb: p.weightLb ?? 0, size: (p.size ?? "medium") as DogSize, photoUri: p.photoUrl ?? undefined,
  sex: p.sex ?? undefined, coat: p.coat ?? undefined, handlingNotes: p.groomingNotes || undefined, vetInfo: p.medicalNotes || undefined,
  rabiesExpiry: (p.vaccines ?? []).find((v: any) => /rabies/i.test(v.name))?.expiresOn,
});
const fromDog = (d: Partial<Dog>) => ({
  ...(d.name !== undefined ? { name: d.name } : {}), ...(d.breed !== undefined ? { breed: d.breed } : {}),
  ...(d.weightLb ? { weightLb: d.weightLb } : {}), ...(d.sex !== undefined ? { sex: d.sex ?? null } : {}), ...(d.coat !== undefined ? { coat: d.coat ?? null } : {}),
  ...(d.handlingNotes !== undefined || d.matting !== undefined || d.okWithDogs !== undefined || d.okWithDryer !== undefined
    ? { groomingNotes: [d.handlingNotes, d.matting && `Matting: ${d.matting}`, d.okWithDogs && `With other dogs: ${d.okWithDogs}`, d.okWithDryer && `Dryer: ${d.okWithDryer}`].filter(Boolean).join("\n") } : {}),
  ...(d.vetInfo !== undefined ? { medicalNotes: d.vetInfo ?? "" } : {}),
  ...(d.rabiesExpiry ? { vaccines: [{ name: "Rabies", expiresOn: d.rabiesExpiry }] } : {}),
  ...(d.photoUri && /^https?:/.test(d.photoUri) ? { photoUrl: d.photoUri } : {}),
});

/** Local-only fields the server doesn't keep (reminder notification ids, intake copy). */
const local = new Map<string, Partial<Appointment>>();
const toAppt = (a: any): Appointment => {
  const status: Appointment["status"] = a.status === "completed" ? "completed" : ["cancelled", "no_show", "skipped"].includes(a.status) ? "cancelled" : "confirmed";
  return {
    id: a.id, ref: a.ref, dogIds: (a.pets ?? []).map((p: any) => p.id), serviceIds: [...new Set<string>((a.items ?? []).map((i: any) => i.serviceId).filter(Boolean))],
    groomerId: a.staffId ?? "", start: a.startsAt ?? `${a.checkIn}T12:00:00Z`, durationMin: a.startsAt && a.endsAt ? Math.round((Date.parse(a.endsAt) - Date.parse(a.startsAt)) / 60000) : 0,
    total: dollars(a.subtotal), payment: a.paymentStatus === "paid" || a.paymentStatus === "deposit_paid" ? "now" : "in_salon", paidAt: a.paymentStatus === "paid" ? a.updatedAt : undefined,
    status, notes: a.customerNotes || undefined, cancellationFee: a.cancellationFee ? dollars(a.cancellationFee) : undefined, ...local.get(a.id),
  };
};

let catalogCache: { at: number; data: any } | null = null;
const page = async () => {
  if (!catalogCache || Date.now() - catalogCache.at > 60_000) catalogCache = { at: Date.now(), data: await call("GET", `/public/businesses/${SLUG}`) };
  return catalogCache.data;
};

export const furwellApi: Api = {
  auth: {
    start: async (email) => { await call("POST", "/auth/start", { body: { email } }); },
    verify: async (email, code) => { const r = await call("POST", "/auth/verify", { body: { email, code } }); registerPush(BASE, r.token, "customer").catch(() => null); return { token: r.token, user: toUser(r.user) }; },
    me: async (token) => { const u = toUser((await call("GET", "/me", { token })).user); registerPush(BASE, token, "customer").catch(() => null); return u; },
    updateProfile: async (token, patch) => toUser((await call("PATCH", "/me", { token, body: { ...(patch.name ? { name: patch.name } : {}), ...(patch.phone !== undefined ? { phone: patch.phone || null } : {}) } })).user),
    signOut: async (token) => { await call("POST", "/auth/sign-out", { token }).catch(() => {}); },
  },
  catalog: {
    get: async (): Promise<Catalog> => {
      const d = await page();
      const b = d.business;
      const grooming = d.services.filter((s: any) => s.careType === "grooming");
      const cats = [...new Set<string>(grooming.map((s: any) => s.category || "Services"))];
      const hours: { weekday: number; open: number; close: number }[] = d.hours ?? [];
      return {
        salon: {
          name: b.name, kind: b.kind === "mobile" ? "Mobile grooming" : "Grooming salon", rating: b.ratingAvg ?? 0, reviews: b.ratingCount ?? 0,
          address: b.address ?? b.city ?? "", fullAddress: [b.address, b.city, b.region].filter(Boolean).join(", "), lat: b.lat ?? 0, lng: b.lng ?? 0, phone: b.phone ?? "",
          opensAt: hours.length ? Math.min(...hours.map((h) => h.open)) : 540, closesAt: hours.length ? Math.max(...hours.map((h) => h.close)) : 1020,
          closedWeekdays: [0, 1, 2, 3, 4, 5, 6].filter((w) => !hours.some((h) => h.weekday === w)),
          about: b.description ?? "", arrival: b.kind === "mobile" ? "We come to you. Have your pet ready a few minutes before." : "Please arrive 5 minutes early.",
          policy: `Free cancellation up to ${d.policy?.cancelWindowHours ?? 24} hours before. After that, ${d.policy?.cancelFeePct ?? 50}% of the visit is charged.`,
          lateCancelHours: d.policy?.cancelWindowHours ?? 24, lateCancelFeePct: d.policy?.cancelFeePct ?? 50,
        },
        categories: cats.map((c) => ({ id: c, name: c })),
        services: grooming.map((s: any) => ({
          id: s.id, categoryIds: [s.category || "Services"], name: s.name, description: s.description,
          durationMin: s.duration, price: { small: dollars(s.price.small), medium: dollars(s.price.medium), large: dollars(s.price.large), giant: dollars(s.price.giant) },
        })),
        groomers: d.staff.map((s: any) => ({ id: s.id, name: s.name })),
      };
    },
  },
  dogs: {
    list: async (token) => (await call("GET", `/public/me/businesses/${SLUG}/pets`, { token })).pets.map(toDog),
    create: async (token, dog) => toDog((await call("POST", `/public/me/businesses/${SLUG}/pets`, { token, body: fromDog(dog) })).pet),
    update: async (token, id, patch) => toDog((await call("PATCH", `/public/me/businesses/${SLUG}/pets/${id}`, { token, body: fromDog(patch) })).pet),
    remove: async (token, id) => { await call("DELETE", `/public/me/businesses/${SLUG}/pets/${id}`, { token }); },
  },
  availability: {
    slots: async (q): Promise<Slot[]> => {
      if (!q.serviceIds?.length) return [];
      const qs = new URLSearchParams({ careType: "grooming", date: q.date, serviceIds: q.serviceIds.join(","), sizes: (q.sizes ?? []).join(","), ...(q.groomerId ? { staffId: q.groomerId } : {}) });
      const r = await call("GET", `/public/businesses/${SLUG}/availability?${qs}`);
      return r.slots.map((s: any) => ({ minutes: s.minutes, groomerId: s.staffId }));
    },
  },
  appointments: {
    list: async (token) => (await call("GET", "/public/me/bookings", { token })).bookings.filter((a: any) => a.business?.slug === SLUG && a.careType === "grooming").map(toAppt),
    create: async (token, a) => {
      const payOnline = a.payment === "now" && config.stripeEnabled;
      const r = await call("POST", `/public/me/businesses/${SLUG}/bookings`, { token, body: { via: "booking_link", careType: "grooming", petIds: a.dogIds, serviceIds: a.serviceIds, start: a.start, staffId: a.groomerId, notes: a.notes, payOnline } });
      const list = (await call("GET", "/public/me/bookings", { token })).bookings;
      const full = list.find((x: any) => x.id === r.appointment.id) ?? r.appointment;
      return { ...toAppt(full), paymentClientSecret: r.payment?.clientSecret };
    },
    reschedule: async (token, id, start, groomerId) => { await call("POST", `/public/me/bookings/${id}/reschedule`, { token, body: { start, staffId: groomerId || null } }); return furwellApi.appointments.list(token).then((l) => l.find((x) => x.id === id)!); },
    cancel: async (token, id) => { await call("POST", `/public/me/bookings/${id}/cancel`, { token, body: {} }); return furwellApi.appointments.list(token).then((l) => l.find((x) => x.id === id)!); },
    submitIntake: async (token, id, form) => {
      const text = `Intake (signed ${form.signedName}): emergency contact ${form.emergencyName} ${form.emergencyPhone}; vaccines up to date: ${form.vaccinesUpToDate ? "yes" : "NO"}; photos OK: ${form.photoConsent ? "yes" : "no"}${form.healthNotes ? `; health: ${form.healthNotes}` : ""}`;
      const r = await call("POST", `/public/me/bookings/${id}/intake`, { token, body: { text } });
      local.set(id, { ...local.get(id), intake: form });
      return toAppt(r.appointment);
    },
    update: async (token, id, patch) => { local.set(id, { ...local.get(id), ...patch }); return (await furwellApi.appointments.list(token)).find((x) => x.id === id)!; },
    confirmPayment: async (token, id) => toAppt((await call("POST", `/public/me/bookings/${id}/payment-confirmed`, { token, body: {} })).appointment),
  },
  waitlist: {
    join: async (token, req) => {
      const shift = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
      const today = new Date().toISOString().slice(0, 10);
      const from = shift(req.date, -req.flexibleDays) < today ? today : shift(req.date, -req.flexibleDays);
      const r = await call("POST", `/public/me/businesses/${SLUG}/waitlist`, { token, body: { petIds: req.dogIds, serviceIds: req.serviceIds, dateFrom: from, dateTo: shift(req.date, req.flexibleDays), partOfDay: req.timeOfDay } });
      return { id: r.entry.id };
    },
  },
  payments: {
    createPaymentSheet: async () => { throw new ApiError("Furwell takes payment after booking.", 400, "pay_after_booking"); },
    createSetupSheet: async (token) => { const r = await call("POST", `/public/me/businesses/${SLUG}/card/setup`, { token, body: {} }); return { setupIntent: r.clientSecret, customerSessionClientSecret: "", customer: "" }; },
    listMethods: async (token): Promise<PaymentMethod[]> => (await call("GET", `/public/me/businesses/${SLUG}/cards`, { token })).cards,
    addDemoMethod: async (token) => {
      // Test-mode Furwell saves a test card as soon as setup starts.
      await call("POST", `/public/me/businesses/${SLUG}/card/setup`, { token, body: {} });
      const cards = (await call("GET", `/public/me/businesses/${SLUG}/cards`, { token })).cards;
      if (!cards.length) throw new ApiError("Add a card with Stripe (set EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY).", 400, "stripe_required");
      return cards[0];
    },
    removeMethod: async (token, id) => { await call("DELETE", `/public/me/businesses/${SLUG}/cards/${id}`, { token }); },
  },
};
