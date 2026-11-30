import AsyncStorage from "@react-native-async-storage/async-storage";
import { availableSlots } from "@/lib/availability";
import { DEMO_CATALOG } from "@/lib/catalog";
import { cardBrand } from "@/lib/format";
import type { Appointment, Dog, PaymentMethod, User } from "@/lib/types";
import { config } from "../config";
import { ApiError, type Api } from "./types";

/**
 * Demo backend that lives on the device (AsyncStorage). It follows the same rules the
 * real API should: availability, late-cancel fees, declined cards, intake forms.
 */

interface Db {
  users: Record<string, User>;
  tokens: Record<string, string>; // token -> userId
  dogs: Record<string, Dog[]>; // userId -> dogs
  appointments: Record<string, Appointment[]>;
  methods: Record<string, PaymentMethod[]>;
  waitlist: { id: string; userId: string }[];
}

const KEY = "ff-demo-db-v1";
const DECLINE = "4000000000000002";
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const id = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const ref = () => `FF-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

let cache: Db | null = null;

async function load(): Promise<Db> {
  if (cache) return cache;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    cache = raw ? (JSON.parse(raw) as Db) : empty();
  } catch {
    cache = empty();
  }
  return cache;
}
async function save() {
  if (!cache) return;
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // storage full or unavailable: keep in memory
  }
}
function empty(): Db {
  return { users: {}, tokens: {}, dogs: {}, appointments: {}, methods: {}, waitlist: [] };
}

function seedFor(userId: string, db: Db) {
  /** `days` from today, nudged forward off the salon's closed weekdays. */
  const at = (days: number, h: number, m: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    while (DEMO_CATALOG.salon.closedWeekdays.includes(d.getDay())) d.setDate(d.getDate() + (days >= 0 ? 1 : -1));
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  db.dogs[userId] = [
    { id: "d-biscuit", name: "Biscuit", breed: "Cavapoo", weightLb: 22, size: "medium", coat: "Curly", sex: "male", ageYears: 3 },
    { id: "d-juno", name: "Juno", breed: "Golden Retriever", weightLb: 68, size: "large", coat: "Double", sex: "female", ageYears: 6 },
  ];
  db.methods[userId] = [{ id: "pm-demo-4242", brand: "Visa", last4: "4242", expMonth: 9, expYear: 2029 }];
  db.appointments[userId] = [
    {
      id: "a-upcoming",
      ref: "FF-3K82Q",
      dogIds: ["d-biscuit"],
      serviceIds: ["s-full"],
      groomerId: "g-maya",
      start: at(7, 13, 45),
      durationMin: 90,
      total: 85,
      payment: "now",
      cardLast4: "4242",
      paidAt: at(-1, 8, 1),
      status: "confirmed",
    },
    { id: "a-past-1", ref: "FF-2H19M", dogIds: ["d-biscuit"], serviceIds: ["s-tidy"], groomerId: "g-theo", start: at(-40, 10, 0), durationMin: 75, total: 65, payment: "in_salon", status: "completed" },
    { id: "a-past-2", ref: "FF-1C77D", dogIds: ["d-juno"], serviceIds: ["s-bath", "s-deshed"], groomerId: "g-priya", start: at(-62, 11, 30), durationMin: 120, total: 110, payment: "now", cardLast4: "4242", status: "completed" },
  ];
}

async function userFor(token: string) {
  const db = await load();
  const uid = db.tokens[token];
  if (!uid || !db.users[uid]) throw new ApiError("Your session has ended. Sign in again.", 401);
  return { db, uid, user: db.users[uid] };
}

function findAppt(db: Db, uid: string, apptId: string) {
  const a = db.appointments[uid]?.find((x) => x.id === apptId);
  if (!a) throw new ApiError("We couldn't find that appointment.", 404);
  return a;
}

export const mockApi: Api = {
  auth: {
    async start(email) {
      await wait();
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new ApiError("Enter a valid email address.", 400);
    },
    async verify(email, code) {
      await wait(400);
      if (code !== config.demoOtp) throw new ApiError("That code isn't right. In demo mode it's 123456.", 400, "bad_code");
      const db = await load();
      const key = email.trim().toLowerCase();
      let user = Object.values(db.users).find((u) => u.email === key);
      if (!user) {
        const name = key.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
        user = { id: id("u"), email: key, name };
        db.users[user.id] = user;
        seedFor(user.id, db);
      }
      const token = id("t");
      db.tokens[token] = user.id;
      await save();
      return { token, user };
    },
    async me(token) {
      const { user } = await userFor(token);
      return user;
    },
    async updateProfile(token, patch) {
      await wait();
      const { db, uid } = await userFor(token);
      db.users[uid] = { ...db.users[uid], ...patch };
      await save();
      return db.users[uid];
    },
    async signOut(token) {
      const db = await load();
      delete db.tokens[token];
      await save();
    },
  },

  catalog: {
    async get() {
      await wait(150);
      return DEMO_CATALOG;
    },
  },

  dogs: {
    async list(token) {
      await wait(150);
      const { db, uid } = await userFor(token);
      return db.dogs[uid] ?? [];
    },
    async create(token, dog) {
      await wait();
      const { db, uid } = await userFor(token);
      const created = { ...dog, id: id("d") };
      db.dogs[uid] = [...(db.dogs[uid] ?? []), created];
      await save();
      return created;
    },
    async update(token, dogId, patch) {
      await wait();
      const { db, uid } = await userFor(token);
      const list = db.dogs[uid] ?? [];
      const i = list.findIndex((d) => d.id === dogId);
      if (i < 0) throw new ApiError("We couldn't find that dog.", 404);
      list[i] = { ...list[i], ...patch, id: dogId };
      await save();
      return list[i];
    },
    async remove(token, dogId) {
      await wait();
      const { db, uid } = await userFor(token);
      const upcoming = (db.appointments[uid] ?? []).some(
        (a) => a.dogIds.includes(dogId) && (a.status === "confirmed" || a.status === "action_required"),
      );
      if (upcoming) throw new ApiError("This dog has an upcoming appointment. Cancel it first.", 409);
      db.dogs[uid] = (db.dogs[uid] ?? []).filter((d) => d.id !== dogId);
      await save();
    },
  },

  availability: {
    async slots({ date, durationMin, groomerId, excludeAppointmentId }) {
      await wait(200);
      const db = await load();
      const booked = Object.values(db.appointments)
        .flat()
        .filter((a) => a.id !== excludeAppointmentId && (a.status === "confirmed" || a.status === "action_required"));
      return availableSlots({
        date,
        durationMin,
        groomerId,
        groomerIds: DEMO_CATALOG.groomers.map((g) => g.id),
        hours: DEMO_CATALOG.salon,
        booked,
        demoBusy: true,
      });
    },
  },

  appointments: {
    async list(token) {
      await wait(150);
      const { db, uid } = await userFor(token);
      const now = Date.now();
      // roll finished visits into "completed"
      for (const a of db.appointments[uid] ?? []) {
        if ((a.status === "confirmed" || a.status === "action_required") && new Date(a.start).getTime() + a.durationMin * 60000 < now) {
          a.status = "completed";
        }
      }
      return [...(db.appointments[uid] ?? [])];
    },
    async create(token, input) {
      await wait(600);
      const { db, uid } = await userFor(token);
      const local = new Date(input.start);
      const localIso = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
      const slots = await mockApi.availability.slots({ date: localIso, durationMin: input.durationMin, groomerId: input.groomerId });
      const minutes = local.getHours() * 60 + local.getMinutes();
      const slot = slots.find((s) => s.minutes === minutes);
      if (!slot) throw new ApiError("That time was just taken. Pick another one.", 409, "slot_taken");

      let cardLast4: string | undefined;
      if (input.payment === "now") {
        if (input.demoCard) {
          const n = input.demoCard.number.replace(/\D/g, "");
          if (n === DECLINE) throw new ApiError("We couldn't process your card. Try another one.", 402, "card_declined");
          cardLast4 = n.slice(-4);
        } else if (input.paymentMethodId) {
          const pm = db.methods[uid]?.find((m) => m.id === input.paymentMethodId);
          if (!pm) throw new ApiError("That card is no longer saved. Choose another.", 400);
          cardLast4 = pm.last4;
        } else if (input.paymentIntentId) {
          cardLast4 = "••••";
        } else {
          cardLast4 = db.methods[uid]?.[0]?.last4;
          if (!cardLast4) throw new ApiError("Add a card to pay now.", 400);
        }
      }
      const appt: Appointment = {
        id: id("a"),
        ref: ref(),
        dogIds: input.dogIds,
        serviceIds: input.serviceIds,
        groomerId: slot.groomerId,
        start: input.start,
        durationMin: input.durationMin,
        total: input.total,
        payment: input.payment,
        cardLast4,
        paidAt: input.payment === "now" ? new Date().toISOString() : undefined,
        paymentIntentId: input.paymentIntentId,
        status: input.firstVisit ? "action_required" : "confirmed",
        notes: input.notes,
      };
      db.appointments[uid] = [appt, ...(db.appointments[uid] ?? [])];
      await save();
      return appt;
    },
    async reschedule(token, apptId, start, groomerId) {
      await wait(500);
      const { db, uid } = await userFor(token);
      const a = findAppt(db, uid, apptId);
      const local = new Date(start);
      const iso = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
      const slots = await mockApi.availability.slots({ date: iso, durationMin: a.durationMin, groomerId, excludeAppointmentId: a.id });
      if (!slots.some((s) => s.minutes === local.getHours() * 60 + local.getMinutes())) {
        throw new ApiError("That time was just taken. Pick another one.", 409, "slot_taken");
      }
      a.start = start;
      a.groomerId = groomerId;
      await save();
      return a;
    },
    async cancel(token, apptId) {
      await wait(500);
      const { db, uid } = await userFor(token);
      const a = findAppt(db, uid, apptId);
      const hours = (new Date(a.start).getTime() - Date.now()) / 3600000;
      a.cancellationFee = hours < DEMO_CATALOG.salon.lateCancelHours ? Math.round((a.total * DEMO_CATALOG.salon.lateCancelFeePct) / 100) : 0;
      a.status = "cancelled";
      await save();
      return a;
    },
    async submitIntake(token, apptId, form) {
      await wait(500);
      const { db, uid } = await userFor(token);
      const a = findAppt(db, uid, apptId);
      a.intake = form;
      if (a.status === "action_required") a.status = "confirmed";
      await save();
      return a;
    },
    async update(token, apptId, patch) {
      const { db, uid } = await userFor(token);
      const a = findAppt(db, uid, apptId);
      Object.assign(a, patch);
      await save();
      return a;
    },
  },

  waitlist: {
    async join(token) {
      await wait(400);
      const { db, uid } = await userFor(token);
      const entry = { id: id("w"), userId: uid };
      db.waitlist.push(entry);
      await save();
      return { id: entry.id };
    },
  },

  payments: {
    async createPaymentSheet() {
      throw new ApiError("Stripe isn't set up. Add your keys to .env to take real payments.", 501);
    },
    async createSetupSheet() {
      throw new ApiError("Stripe isn't set up. Add your keys to .env to take real payments.", 501);
    },
    async listMethods(token) {
      await wait(150);
      const { db, uid } = await userFor(token);
      return db.methods[uid] ?? [];
    },
    async addDemoMethod(token, card) {
      await wait(400);
      const { db, uid } = await userFor(token);
      const n = card.number.replace(/\D/g, "");
      if (n === DECLINE) throw new ApiError("We couldn't save that card. Try another one.", 402, "card_declined");
      const pm: PaymentMethod = { id: id("pm"), brand: cardBrand(n), last4: n.slice(-4), expMonth: card.expMonth, expYear: card.expYear };
      db.methods[uid] = [...(db.methods[uid] ?? []), pm];
      await save();
      return pm;
    },
    async removeMethod(token, pmId) {
      await wait(300);
      const { db, uid } = await userFor(token);
      db.methods[uid] = (db.methods[uid] ?? []).filter((m) => m.id !== pmId);
      await save();
    },
  },
};

/** Wipes the demo database (Profile → Reset demo data). */
export async function resetDemoData() {
  cache = empty();
  await AsyncStorage.removeItem(KEY);
}
