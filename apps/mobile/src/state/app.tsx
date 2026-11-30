import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { DEMO_CATALOG } from "@/lib/catalog";
import { listNames } from "@/lib/format";
import type { Appointment, Catalog, Dog, IntakeForm, NewAppointment, PaymentMethod, Session, User, WaitlistRequest } from "@/lib/types";
import { api, ApiError } from "@/services/api";
import { resetDemoData } from "@/services/api/mock";
import { config } from "@/services/config";
import { cancelReminders, scheduleReminders } from "@/services/device";
import { prefs, secure } from "@/services/storage";

export interface Draft {
  dogIds: string[];
  serviceIds: string[];
  groomerId: string | null;
  date: string | null;
  slot: number | null;
  slotGroomerId: string | null;
  notes: string;
  firstVisit: boolean;
  payment: "now" | "in_salon";
}

export const emptyDraft = (): Draft => ({
  dogIds: [],
  serviceIds: [],
  groomerId: null,
  date: null,
  slot: null,
  slotGroomerId: null,
  notes: "",
  firstVisit: false,
  payment: "now",
});

type Status = "loading" | "signedOut" | "signedIn";

interface AppCtx {
  status: Status;
  user: User | null;
  token: string | null;
  catalog: Catalog;
  dogs: Dog[];
  appointments: Appointment[];
  methods: PaymentMethod[];
  remindersOn: boolean;
  draft: Draft;
  refreshing: boolean;
  setDraft: (patch: Partial<Draft>) => void;
  resetDraft: () => void;
  signIn: (session: Session) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  updateProfile: (patch: Partial<Pick<User, "name" | "phone">>) => Promise<void>;
  saveDog: (dog: Omit<Dog, "id">, id?: string) => Promise<Dog>;
  removeDog: (id: string) => Promise<void>;
  book: (a: NewAppointment) => Promise<Appointment>;
  reschedule: (id: string, start: string, groomerId: string) => Promise<Appointment>;
  cancel: (id: string) => Promise<Appointment>;
  submitIntake: (id: string, form: IntakeForm) => Promise<void>;
  joinWaitlist: (req: WaitlistRequest) => Promise<void>;
  reloadMethods: () => Promise<void>;
  addDemoCard: (card: { number: string; expMonth: number; expYear: number }) => Promise<PaymentMethod>;
  removeMethod: (id: string) => Promise<void>;
  setRemindersOn: (on: boolean) => Promise<void>;
  resetDemo: () => Promise<void>;
}

const Ctx = createContext<AppCtx | null>(null);
const TOKEN_KEY = "ff-session-token";
const REMINDERS_KEY = "ff-reminders-on";

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [catalog, setCatalog] = useState<Catalog>(DEMO_CATALOG);
  const [dogs, setDogs] = useState<Dog[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [draft, setDraftState] = useState<Draft>(emptyDraft);
  const [remindersOn, setRemindersState] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const tokenRef = useRef<string | null>(null);

  const need = useCallback(() => {
    if (!tokenRef.current) throw new ApiError("Sign in to continue.", 401);
    return tokenRef.current;
  }, []);

  const clearSession = useCallback(async () => {
    tokenRef.current = null;
    await secure.remove(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setDogs([]);
    setAppointments([]);
    setMethods([]);
    setDraftState(emptyDraft());
    setStatus("signedOut");
  }, []);

  /** Wraps a call: on 401 the session is cleared and the user lands on sign-in. */
  const guarded = useCallback(
    async <T,>(fn: (t: string) => Promise<T>): Promise<T> => {
      try {
        return await fn(need());
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) await clearSession();
        throw e;
      }
    },
    [need, clearSession],
  );

  const loadAll = useCallback(async (t: string) => {
    const [me, cat, ds, as, ms] = await Promise.all([
      api.auth.me(t),
      api.catalog.get(),
      api.dogs.list(t),
      api.appointments.list(t),
      api.payments.listMethods(t).catch(() => [] as PaymentMethod[]),
    ]);
    setUser(me);
    setCatalog(cat);
    setDogs(ds);
    setAppointments(as);
    setMethods(ms);
  }, []);

  useEffect(() => {
    (async () => {
      setRemindersState(await prefs.get(REMINDERS_KEY, true));
      const saved = await secure.get(TOKEN_KEY);
      if (!saved) return setStatus("signedOut");
      tokenRef.current = saved;
      setToken(saved);
      try {
        await loadAll(saved);
        setStatus("signedIn");
      } catch {
        await clearSession();
      }
    })();
  }, [loadAll, clearSession]);

  const value = useMemo<AppCtx>(() => {
    const dogNames = (ids: string[]) => listNames(dogs.filter((d) => ids.includes(d.id)).map((d) => d.name));
    return {
      status,
      user,
      token,
      catalog,
      dogs,
      appointments,
      methods,
      remindersOn,
      draft,
      refreshing,
      setDraft: (patch) => setDraftState((d) => ({ ...d, ...patch })),
      resetDraft: () => setDraftState(emptyDraft()),
      async signIn(session) {
        tokenRef.current = session.token;
        await secure.set(TOKEN_KEY, session.token);
        setToken(session.token);
        await loadAll(session.token);
        setStatus("signedIn");
      },
      async signOut() {
        const t = tokenRef.current;
        if (t) await api.auth.signOut(t).catch(() => {});
        await clearSession();
      },
      async refresh() {
        setRefreshing(true);
        try {
          await guarded(loadAll);
        } finally {
          setRefreshing(false);
        }
      },
      async updateProfile(patch) {
        const u = await guarded((t) => api.auth.updateProfile(t, patch));
        setUser(u);
      },
      async saveDog(dog, id) {
        const saved = await guarded((t) => (id ? api.dogs.update(t, id, dog) : api.dogs.create(t, dog)));
        setDogs((list) => (id ? list.map((d) => (d.id === id ? saved : d)) : [...list, saved]));
        return saved;
      },
      async removeDog(id) {
        await guarded((t) => api.dogs.remove(t, id));
        setDogs((list) => list.filter((d) => d.id !== id));
        setDraftState((d) => ({ ...d, dogIds: d.dogIds.filter((x) => x !== id) }));
      },
      async book(input) {
        let appt = await guarded((t) => api.appointments.create(t, input));
        if (remindersOn) {
          const ids = await scheduleReminders({ id: appt.id, start: appt.start, dogNames: dogNames(appt.dogIds), salonName: catalog.salon.name }).catch(() => []);
          if (ids.length) appt = await guarded((t) => api.appointments.update(t, appt.id, { reminderIds: ids })).catch(() => appt);
        }
        setAppointments((list) => [appt, ...list.filter((a) => a.id !== appt.id)]);
        return appt;
      },
      async reschedule(id, start, groomerId) {
        const old = appointments.find((a) => a.id === id);
        let appt = await guarded((t) => api.appointments.reschedule(t, id, start, groomerId));
        await cancelReminders(old?.reminderIds);
        if (remindersOn) {
          const ids = await scheduleReminders({ id, start, dogNames: dogNames(appt.dogIds), salonName: catalog.salon.name }).catch(() => []);
          appt = await guarded((t) => api.appointments.update(t, id, { reminderIds: ids })).catch(() => appt);
        }
        setAppointments((list) => list.map((a) => (a.id === id ? appt : a)));
        return appt;
      },
      async cancel(id) {
        const appt = await guarded((t) => api.appointments.cancel(t, id));
        await cancelReminders(appt.reminderIds);
        setAppointments((list) => list.map((a) => (a.id === id ? appt : a)));
        return appt;
      },
      async submitIntake(id, form) {
        const appt = await guarded((t) => api.appointments.submitIntake(t, id, form));
        setAppointments((list) => list.map((a) => (a.id === id ? appt : a)));
      },
      async joinWaitlist(req) {
        await guarded((t) => api.waitlist.join(t, req));
      },
      async reloadMethods() {
        setMethods(await guarded((t) => api.payments.listMethods(t)));
      },
      async addDemoCard(card) {
        const pm = await guarded((t) => api.payments.addDemoMethod(t, card));
        setMethods((m) => [...m, pm]);
        return pm;
      },
      async removeMethod(id) {
        await guarded((t) => api.payments.removeMethod(t, id));
        setMethods((m) => m.filter((x) => x.id !== id));
      },
      async setRemindersOn(on) {
        setRemindersState(on);
        await prefs.set(REMINDERS_KEY, on);
      },
      async resetDemo() {
        if (config.mode !== "demo") return;
        await resetDemoData();
        await clearSession();
      },
    };
  }, [status, user, token, catalog, dogs, appointments, methods, remindersOn, draft, refreshing, guarded, loadAll, clearSession]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp must be used inside AppProvider");
  return c;
}

export function errorMessage(e: unknown) {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong. Try again.";
}
