import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { prefs } from "@/services/storage";
import { registerPush } from "@/services/push";
import { FURWELL_API, pro, proToken } from "./api";

export type ProBusiness = { id: string; slug: string; name: string; role: "owner" | "manager" | "front_desk" | "staff"; staffId: string | null; timezone?: string };
type Ctx = {
  status: "loading" | "signedOut" | "signedIn";
  user: { id: string; email: string; name: string | null } | null;
  businesses: ProBusiness[];
  current: (ProBusiness & { timezone: string; kind: string; careTypes: string[] }) | null;
  choose: (id: string) => Promise<void>;
  start: (email: string) => Promise<{ devCode?: string }>;
  verify: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};
const ProCtx = createContext<Ctx | null>(null);

export function ProProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Ctx["status"]>("loading");
  const [user, setUser] = useState<Ctx["user"]>(null);
  const [businesses, setBusinesses] = useState<ProBusiness[]>([]);
  const [current, setCurrent] = useState<Ctx["current"]>(null);

  const pick = useCallback(async (list: ProBusiness[], id?: string | null) => {
    const b = list.find((x) => x.id === id) ?? list[0];
    if (!b) return setCurrent(null);
    const { business } = await pro("GET", `/businesses/${b.id}`);
    setCurrent({ ...b, timezone: business.timezone, kind: business.kind, careTypes: business.careTypes });
    await prefs.set("furwell-pro-business", b.id);
  }, []);

  const refresh = useCallback(async () => {
    const me = await pro<{ user: Ctx["user"]; businesses: ProBusiness[] }>("GET", "/me");
    setUser(me.user);
    setBusinesses(me.businesses);
    const t = proToken.get();
    if (t) registerPush(FURWELL_API, t, "staff").catch(() => null);
    await pick(me.businesses, await prefs.get<string | null>("furwell-pro-business", null));
    setStatus("signedIn");
  }, [pick]);

  useEffect(() => {
    (async () => {
      if (!(await proToken.load())) return setStatus("signedOut");
      try { await refresh(); } catch { await proToken.clear(); setStatus("signedOut"); }
    })();
  }, [refresh]);

  const value = useMemo<Ctx>(() => ({
    status, user, businesses, current,
    choose: (id) => pick(businesses, id),
    start: (email) => pro("POST", "/auth/start", { email }),
    verify: async (email, code) => {
      const r = await pro<{ token: string }>("POST", "/auth/verify", { email, code });
      await proToken.set(r.token);
      await refresh();
    },
    signOut: async () => {
      await pro("POST", "/auth/sign-out").catch(() => {});
      await proToken.clear();
      setUser(null); setBusinesses([]); setCurrent(null); setStatus("signedOut");
    },
    refresh,
  }), [status, user, businesses, current, pick, refresh]);
  return <ProCtx.Provider value={value}>{children}</ProCtx.Provider>;
}

export function usePro() {
  const v = useContext(ProCtx);
  if (!v) throw new Error("usePro outside ProProvider");
  return v;
}
