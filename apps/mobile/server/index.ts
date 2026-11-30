/**
 * Reference backend for the Fetch & Fluff app (live mode).
 *
 * Run:   cd server && npm install && npm start      (Node 22.18+ runs .ts directly)
 * App:   EXPO_PUBLIC_API_URL=http://<your-computer-ip>:4000 in the app's .env
 *
 * It implements every endpoint in src/services/api/http.ts, stores data in server/data.json,
 * and takes payments with Stripe when STRIPE_SECRET_KEY is set. Swap the JSON store and the
 * console "email" for your real database and email provider before going to production.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, randomInt, createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import Stripe from "stripe";
import { availableSlots } from "../src/lib/availability.ts";
import { DEMO_CATALOG } from "../src/lib/catalog.ts";

// ---------- config ----------
const PORT = Number(process.env.PORT ?? 4000);
const DB_FILE = new URL("./data.json", import.meta.url);
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET ?? "";
const DEV_CODES = process.env.NODE_ENV !== "production"; // log sign-in codes to the console
const catalog = DEMO_CATALOG; // replace with a DB read if staff edit services/prices

// ---------- types (mirrors src/lib/types.ts) ----------
type Size = "small" | "medium" | "large" | "giant";
interface User { id: string; email: string; name: string; phone?: string; stripeCustomerId?: string }
interface Dog { id: string; userId: string; name: string; size: Size; weightLb: number; [k: string]: unknown }
interface Appt {
  id: string; userId: string; ref: string; dogIds: string[]; serviceIds: string[]; groomerId: string; start: string;
  durationMin: number; total: number; payment: "now" | "in_salon"; cardLast4?: string; paidAt?: string; paymentIntentId?: string;
  status: "confirmed" | "action_required" | "completed" | "cancelled"; notes?: string; cancellationFee?: number;
  reminderIds?: string[]; intake?: unknown;
}
interface Db {
  users: User[];
  sessions: Record<string, string>; // sha256(token) -> userId
  codes: Record<string, { hash: string; expires: number; tries: number }>;
  dogs: Dog[];
  appointments: Appt[];
  waitlist: unknown[];
  demoMethods: Record<string, { id: string; brand: string; last4: string; expMonth: number; expYear: number }[]>;
}

const db: Db = existsSync(DB_FILE)
  ? JSON.parse(readFileSync(DB_FILE, "utf8"))
  : { users: [], sessions: {}, codes: {}, dogs: [], appointments: [], waitlist: [], demoMethods: {} };
const save = () => writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

// ---------- helpers ----------
class HttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const id = (p: string) => `${p}_${randomBytes(8).toString("hex")}`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ref = () => `FF-${randomBytes(3).toString("hex").toUpperCase().slice(0, 5)}`;
const sizeFor = (lb: number): Size => (lb <= 20 ? "small" : lb <= 50 ? "medium" : lb <= 90 ? "large" : "giant");
const localIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function body<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {} as T;
  try { return JSON.parse(raw) as T; } catch { throw new HttpError(400, "Invalid JSON body."); }
}
async function rawBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function auth(req: IncomingMessage): User {
  const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const uid = token ? db.sessions[sha(token)] : undefined;
  const user = uid && db.users.find((u) => u.id === uid);
  if (!user) throw new HttpError(401, "Your session has ended. Sign in again.");
  return user;
}

/** Prices a booking from the server's catalog and the user's own dogs. */
function price(user: User, dogIds: string[], serviceIds: string[]) {
  const dogs = dogIds.map((d) => db.dogs.find((x) => x.id === d && x.userId === user.id));
  if (!dogs.length || dogs.some((d) => !d)) throw new HttpError(400, "Choose at least one of your dogs.");
  const services = serviceIds.map((s) => catalog.services.find((x) => x.id === s));
  if (!services.length || services.some((s) => !s)) throw new HttpError(400, "Choose at least one service.");
  let total = 0, durationMin = 0;
  for (const d of dogs) for (const s of services) { total += s!.price[d!.size]; durationMin += s!.durationMin[d!.size]; }
  return { total, durationMin };
}

function slotsFor(date: string, durationMin: number, groomerId: string | null, exclude?: string) {
  return availableSlots({
    date, durationMin, groomerId,
    groomerIds: catalog.groomers.map((g) => g.id),
    hours: catalog.salon,
    booked: db.appointments.filter((a) => a.id !== exclude && (a.status === "confirmed" || a.status === "action_required")),
  });
}

function assertSlot(start: string, durationMin: number, groomerId: string | null, exclude?: string) {
  const d = new Date(start);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, "Invalid start time.");
  const m = d.getHours() * 60 + d.getMinutes();
  const slot = slotsFor(localIso(d), durationMin, groomerId, exclude).find((s) => s.minutes === m);
  if (!slot) throw new HttpError(409, "That time was just taken. Pick another one.", "slot_taken");
  return slot;
}

/** CustomerSession lets PaymentSheet show, save and remove the customer's cards. */
async function customerSession(customer: string) {
  const cs = await stripe!.customerSessions.create({
    customer,
    components: {
      mobile_payment_element: {
        enabled: true,
        features: { payment_method_save: "enabled", payment_method_redisplay: "enabled", payment_method_remove: "enabled" },
      },
    },
  });
  return cs.client_secret;
}

async function stripeCustomer(user: User) {
  if (!stripe) throw new HttpError(501, "Stripe isn't configured on the server.");
  if (user.stripeCustomerId) return user.stripeCustomerId;
  const c = await stripe.customers.create({ email: user.email, name: user.name, metadata: { userId: user.id } });
  user.stripeCustomerId = c.id;
  save();
  return c.id;
}

const publicAppt = ({ userId: _u, ...a }: Appt) => a;
const publicDog = ({ userId: _u, ...d }: Dog) => d;

// ---------- routes ----------
type Handler = (req: IncomingMessage, params: Record<string, string>, url: URL) => Promise<unknown>;
const routes: [string, RegExp, Handler][] = [];
const route = (method: string, path: string, h: Handler) =>
  routes.push([method, new RegExp("^" + path.replace(/:(\w+)/g, "(?<$1>[^/]+)") + "$"), h]);

// Auth: email one-time code
route("POST", "/auth/start", async (req) => {
  const { email } = await body<{ email?: string }>(req);
  const key = (email ?? "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(key)) throw new HttpError(400, "Enter a valid email address.");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  db.codes[key] = { hash: sha(code), expires: Date.now() + 10 * 60_000, tries: 0 };
  save();
  // TODO: send with your email provider (Resend, Postmark, SES…)
  if (DEV_CODES) console.log(`[auth] sign-in code for ${key}: ${code}`);
  return { ok: true };
});
route("POST", "/auth/verify", async (req) => {
  const { email, code } = await body<{ email?: string; code?: string }>(req);
  const key = (email ?? "").trim().toLowerCase();
  const entry = db.codes[key];
  if (!entry || entry.expires < Date.now()) throw new HttpError(400, "That code has expired. Ask for a new one.", "expired");
  if (++entry.tries > 5) throw new HttpError(429, "Too many tries. Ask for a new code.");
  if (entry.hash !== sha(String(code ?? ""))) { save(); throw new HttpError(400, "That code isn't right.", "bad_code"); }
  delete db.codes[key];
  let user = db.users.find((u) => u.email === key);
  if (!user) {
    user = { id: id("usr"), email: key, name: key.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) };
    db.users.push(user);
  }
  const token = randomBytes(32).toString("base64url");
  db.sessions[sha(token)] = user.id;
  save();
  return { token, user: { id: user.id, email: user.email, name: user.name, phone: user.phone } };
});
route("POST", "/auth/sign-out", async (req) => {
  const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  delete db.sessions[sha(token)];
  save();
  return null;
});
route("GET", "/me", async (req) => { const u = auth(req); return { id: u.id, email: u.email, name: u.name, phone: u.phone }; });
route("PATCH", "/me", async (req) => {
  const u = auth(req);
  const p = await body<{ name?: string; phone?: string }>(req);
  if (p.name !== undefined) u.name = String(p.name).slice(0, 80);
  if (p.phone !== undefined) u.phone = String(p.phone).slice(0, 30) || undefined;
  save();
  return { id: u.id, email: u.email, name: u.name, phone: u.phone };
});

// Catalog + availability (public)
route("GET", "/catalog", async () => catalog);
route("GET", "/availability", async (_req, _p, url) => {
  const date = url.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "date must be YYYY-MM-DD");
  return slotsFor(date, Number(url.searchParams.get("durationMin") ?? 60), url.searchParams.get("groomerId"), url.searchParams.get("excludeAppointmentId") ?? undefined);
});

// Dogs
route("GET", "/dogs", async (req) => { const u = auth(req); return db.dogs.filter((d) => d.userId === u.id).map(publicDog); });
route("POST", "/dogs", async (req) => {
  const u = auth(req);
  const d = await body<Partial<Dog>>(req);
  if (!d.name || !Number(d.weightLb)) throw new HttpError(400, "Name and weight are required.");
  const dog: Dog = { ...d, id: id("dog"), userId: u.id, name: String(d.name), weightLb: Number(d.weightLb), size: sizeFor(Number(d.weightLb)) };
  db.dogs.push(dog);
  save();
  return publicDog(dog);
});
route("PATCH", "/dogs/:id", async (req, p) => {
  const u = auth(req);
  const dog = db.dogs.find((d) => d.id === p.id && d.userId === u.id);
  if (!dog) throw new HttpError(404, "We couldn't find that dog.");
  const patch = await body<Partial<Dog>>(req);
  Object.assign(dog, patch, { id: dog.id, userId: u.id });
  if (patch.weightLb) dog.size = sizeFor(Number(patch.weightLb));
  save();
  return publicDog(dog);
});
route("DELETE", "/dogs/:id", async (req, p) => {
  const u = auth(req);
  if (db.appointments.some((a) => a.userId === u.id && a.dogIds.includes(p.id) && (a.status === "confirmed" || a.status === "action_required"))) {
    throw new HttpError(409, "This dog has an upcoming appointment. Cancel it first.");
  }
  db.dogs = db.dogs.filter((d) => !(d.id === p.id && d.userId === u.id));
  save();
  return null;
});

// Appointments
route("GET", "/appointments", async (req) => {
  const u = auth(req);
  const now = Date.now();
  for (const a of db.appointments) {
    if (a.userId === u.id && (a.status === "confirmed" || a.status === "action_required") && new Date(a.start).getTime() + a.durationMin * 60_000 < now) a.status = "completed";
  }
  return db.appointments.filter((a) => a.userId === u.id).map(publicAppt);
});
route("POST", "/appointments", async (req) => {
  const u = auth(req);
  const b = await body<{ dogIds: string[]; serviceIds: string[]; groomerId: string | null; start: string; payment: "now" | "in_salon"; notes?: string; firstVisit?: boolean; paymentIntentId?: string; paymentMethodId?: string; demoCard?: { number: string } }>(req);
  const { total, durationMin } = price(u, b.dogIds ?? [], b.serviceIds ?? []);
  const slot = assertSlot(b.start, durationMin, b.groomerId ?? null);
  const appt: Appt = {
    id: id("apt"), userId: u.id, ref: ref(), dogIds: b.dogIds, serviceIds: b.serviceIds, groomerId: slot.groomerId, start: new Date(b.start).toISOString(),
    durationMin, total, payment: b.payment === "now" ? "now" : "in_salon", status: b.firstVisit ? "action_required" : "confirmed", notes: b.notes?.slice(0, 1000),
  };
  if (appt.payment === "now") {
    if (stripe) {
      if (!b.paymentIntentId) throw new HttpError(400, "Payment is required.");
      const pi = await stripe.paymentIntents.retrieve(b.paymentIntentId, { expand: ["payment_method"] });
      if (pi.status !== "succeeded" && pi.status !== "processing") throw new HttpError(402, "Payment didn't go through.", "payment_incomplete");
      if (pi.amount !== Math.round(total * 100) || pi.metadata.userId !== u.id) throw new HttpError(400, "Payment doesn't match this booking.");
      if (db.appointments.some((a) => a.paymentIntentId === pi.id)) throw new HttpError(409, "This payment was already used.");
      appt.paymentIntentId = pi.id;
      const pm = pi.payment_method as Stripe.PaymentMethod | null;
      appt.cardLast4 = pm?.card?.last4;
    } else {
      // No Stripe key: demo card rules, same as the on-device mock.
      const n = (b.demoCard?.number ?? "").replace(/\D/g, "");
      if (n === "4000000000000002") throw new HttpError(402, "We couldn't process your card. Try another one.", "card_declined");
      const saved = b.paymentMethodId ? db.demoMethods[u.id]?.find((m) => m.id === b.paymentMethodId) : undefined;
      appt.cardLast4 = saved?.last4 ?? (n ? n.slice(-4) : undefined);
      if (!appt.cardLast4) throw new HttpError(400, "Add a card to pay now.");
    }
    appt.paidAt = new Date().toISOString();
  }
  db.appointments.push(appt);
  save();
  return publicAppt(appt);
});
const ownAppt = (u: User, apptId: string) => {
  const a = db.appointments.find((x) => x.id === apptId && x.userId === u.id);
  if (!a) throw new HttpError(404, "We couldn't find that appointment.");
  return a;
};
route("POST", "/appointments/:id/reschedule", async (req, p) => {
  const u = auth(req);
  const a = ownAppt(u, p.id);
  if (a.status !== "confirmed" && a.status !== "action_required") throw new HttpError(409, "This appointment can't be changed.");
  const { start, groomerId } = await body<{ start: string; groomerId: string }>(req);
  const slot = assertSlot(start, a.durationMin, groomerId ?? null, a.id);
  a.start = new Date(start).toISOString();
  a.groomerId = slot.groomerId;
  save();
  return publicAppt(a);
});
route("POST", "/appointments/:id/cancel", async (req, p) => {
  const u = auth(req);
  const a = ownAppt(u, p.id);
  if (a.status !== "confirmed" && a.status !== "action_required") throw new HttpError(409, "This appointment can't be cancelled.");
  const hours = (new Date(a.start).getTime() - Date.now()) / 3_600_000;
  const fee = hours < catalog.salon.lateCancelHours ? Math.round((a.total * catalog.salon.lateCancelFeePct) / 100) : 0;
  if (stripe && a.paymentIntentId && a.total - fee > 0) {
    await stripe.refunds.create({ payment_intent: a.paymentIntentId, amount: Math.round((a.total - fee) * 100) });
  }
  a.status = "cancelled";
  a.cancellationFee = fee;
  save();
  return publicAppt(a);
});
route("POST", "/appointments/:id/intake", async (req, p) => {
  const u = auth(req);
  const a = ownAppt(u, p.id);
  a.intake = await body(req);
  if (a.status === "action_required") a.status = "confirmed";
  save();
  return publicAppt(a);
});
route("PATCH", "/appointments/:id", async (req, p) => {
  const u = auth(req);
  const a = ownAppt(u, p.id);
  const { reminderIds } = await body<{ reminderIds?: string[] }>(req);
  if (Array.isArray(reminderIds)) a.reminderIds = reminderIds.slice(0, 10).map(String);
  save();
  return publicAppt(a);
});

// Waitlist
route("POST", "/waitlist", async (req) => {
  const u = auth(req);
  const entry = { id: id("wl"), userId: u.id, createdAt: new Date().toISOString(), ...(await body<object>(req)) };
  db.waitlist.push(entry);
  save();
  // TODO: notify the user (SMS) when a matching slot frees up, e.g. on cancel/reschedule.
  return { id: entry.id };
});

// Payments
route("POST", "/payments/payment-sheet", async (req) => {
  const u = auth(req);
  if (!stripe) throw new HttpError(501, "Stripe isn't configured on the server.");
  const { dogIds, serviceIds, description } = await body<{ dogIds: string[]; serviceIds: string[]; description?: string }>(req);
  const { total } = price(u, dogIds ?? [], serviceIds ?? []);
  const customer = await stripeCustomer(u);
  const pi = await stripe.paymentIntents.create({
    amount: Math.round(total * 100),
    currency: "usd",
    customer,
    description: description?.slice(0, 200),
    automatic_payment_methods: { enabled: true },
    metadata: { userId: u.id, dogIds: (dogIds ?? []).join(","), serviceIds: (serviceIds ?? []).join(",") },
  });
  return { paymentIntent: pi.client_secret, paymentIntentId: pi.id, customerSessionClientSecret: await customerSession(customer), customer };
});
route("POST", "/payments/setup-sheet", async (req) => {
  const u = auth(req);
  if (!stripe) throw new HttpError(501, "Stripe isn't configured on the server.");
  const customer = await stripeCustomer(u);
  const si = await stripe.setupIntents.create({ customer, automatic_payment_methods: { enabled: true } });
  return { setupIntent: si.client_secret, customerSessionClientSecret: await customerSession(customer), customer };
});
route("GET", "/payments/methods", async (req) => {
  const u = auth(req);
  if (!stripe) return db.demoMethods[u.id] ?? [];
  if (!u.stripeCustomerId) return [];
  const list = await stripe.paymentMethods.list({ customer: u.stripeCustomerId, type: "card" });
  return list.data.map((m) => ({ id: m.id, brand: (m.card?.brand ?? "card").replace(/^\w/, (c) => c.toUpperCase()), last4: m.card?.last4 ?? "", expMonth: m.card?.exp_month ?? 0, expYear: m.card?.exp_year ?? 0 }));
});
route("POST", "/payments/methods/demo", async (req) => {
  const u = auth(req);
  if (stripe) throw new HttpError(400, "Add cards with Stripe when Stripe is configured.");
  const { number, expMonth, expYear } = await body<{ number: string; expMonth: number; expYear: number }>(req);
  const n = String(number ?? "").replace(/\D/g, "");
  if (n.length < 15) throw new HttpError(400, "Enter a valid card number.");
  if (n === "4000000000000002") throw new HttpError(402, "We couldn't save that card. Try another one.", "card_declined");
  const pm = { id: id("pm"), brand: /^4/.test(n) ? "Visa" : /^5/.test(n) ? "Mastercard" : /^3/.test(n) ? "Amex" : "Card", last4: n.slice(-4), expMonth, expYear };
  (db.demoMethods[u.id] ??= []).push(pm);
  save();
  return pm;
});
route("DELETE", "/payments/methods/:id", async (req, p) => {
  const u = auth(req);
  if (stripe) {
    const pm = await stripe.paymentMethods.retrieve(p.id);
    if (pm.customer !== u.stripeCustomerId) throw new HttpError(404, "Card not found.");
    await stripe.paymentMethods.detach(p.id);
  } else {
    db.demoMethods[u.id] = (db.demoMethods[u.id] ?? []).filter((m) => m.id !== p.id);
    save();
  }
  return null;
});

// ---------- server ----------
const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.CORS_ORIGIN ?? "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
  const url = new URL(req.url ?? "/", "http://localhost");
  const send = (status: number, data: unknown) => {
    if (data === null || data === undefined) { res.writeHead(204).end(); return; }
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };
  try {
    // Stripe webhook: raw body + signature check. Point Stripe at POST /webhooks/stripe.
    if (req.method === "POST" && url.pathname === "/webhooks/stripe") {
      if (!stripe || !WEBHOOK_SECRET) throw new HttpError(501, "Webhooks aren't configured.");
      const event = stripe.webhooks.constructEvent(await rawBody(req), String(req.headers["stripe-signature"] ?? ""), WEBHOOK_SECRET);
      if (event.type === "payment_intent.payment_failed") console.warn("[stripe] payment failed", event.data.object.id);
      if (event.type === "charge.refunded") console.log("[stripe] refunded", event.data.object.id);
      return send(200, { received: true });
    }
    for (const [method, re, h] of routes) {
      if (method !== req.method) continue;
      const m = re.exec(url.pathname);
      if (m) return send(200, await h(req, (m.groups ?? {}) as Record<string, string>, url));
    }
    throw new HttpError(404, "Not found.");
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { message: e.message, code: e.code });
    if (e instanceof Stripe.errors.StripeError) return send(e.statusCode ?? 402, { message: e.message, code: e.code });
    console.error(e);
    return send(500, { message: "Something went wrong on our side. Try again." });
  }
});

server.listen(PORT, () => {
  console.log(`Fetch & Fluff API on http://localhost:${PORT}  (Stripe: ${stripe ? "on" : "off, demo cards"})`);
});
