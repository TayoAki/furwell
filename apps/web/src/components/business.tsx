"use client";
import clsx from "clsx";
import { Globe, Sparkles, BarChart3, BedDouble, Bot, Clock, CalendarDays, FileSignature, Inbox, LogOut, MapPinned, Megaphone, PawPrint, Receipt, Repeat, Route, Scissors, Settings, Star, Tent, Truck, Users, UsersRound, FileText, PartyPopper, ClipboardList, Timer, ChefHat, Wallet, Clock4 } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, session } from "@/lib/api";

export interface BusinessCtx {
  business: any;
  role: string;
  staffId: string | null;
  can: (p: "manage" | "billing" | "front" | "reports") => boolean;
  reload: () => Promise<void>;
}
const Ctx = createContext<BusinessCtx | null>(null);
export const useBusiness = () => useContext(Ctx)!;

const ROLE_CAN: Record<string, string[]> = { owner: ["manage", "billing", "front", "reports"], manager: ["manage", "front", "reports"], front_desk: ["front"], staff: [] };

export function BusinessShell({ children }: { children: React.ReactNode }) {
  const { bid } = useParams<{ bid: string }>();
  const path = usePathname();
  const router = useRouter();
  const [state, setState] = useState<{ business: any; role: string; staffId: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setState(await api("GET", `/businesses/${bid}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load this business.");
    }
  }, [bid]);
  useEffect(() => {
    if (!session.get()) { router.replace(`/login?next=${encodeURIComponent(path)}`); return; }
    reload();
  }, [reload, router, path]);

  if (error) return <div className="p-10 text-center text-muted">{error} <Link className="underline" href="/dashboard">Back</Link></div>;
  if (!state) return <div className="p-10 text-center text-muted">Loading…</div>;
  const can = (p: string) => ROLE_CAN[state.role]?.includes(p) ?? false;
  const care: string[] = state.business.careTypes;
  const mobile = ["mobile", "hybrid", "scooper"].includes(state.business.kind);
  const bakery = state.business.industry === "baking";
  const nav = [
    { href: "", label: "Calendar", icon: CalendarDays, show: true },
    { href: "/assistant", label: "Assistant", icon: Sparkles, show: true },
    { href: "/website", label: "Website", icon: Globe, show: can("manage") },
    { href: "/routes", label: "Routes", icon: Route, show: mobile },
    { href: "/orders", label: "Orders & bake list", icon: ClipboardList, show: bakery },
    { href: "/quotes", label: bakery ? "Custom cake quotes" : "Quotes", icon: FileText, show: care.includes("event") && can("front") },
    { href: "/jobs", label: "Jobs", icon: PartyPopper, show: care.includes("event") && !bakery },
    { href: "/drops", label: "Drops", icon: Timer, show: bakery && can("front") },
    { href: "/pickups", label: "Weekly pickups", icon: Repeat, show: bakery && can("front") },
    { href: "/recipes", label: "Recipes & costs", icon: ChefHat, show: bakery && can("manage") },
    { href: "/money", label: "Money", icon: Wallet, show: bakery && can("reports") },
    { href: "/bakery", label: "Pickup times & labels", icon: Clock4, show: bakery && can("manage") },
    { href: "/deliveries", label: "Deliveries", icon: Truck, show: care.includes("rental") },
    { href: "/boarding", label: "Boarding & daycare", icon: BedDouble, show: care.includes("boarding") || care.includes("daycare") },
    { href: "/inbox", label: "Inbox", icon: Inbox, show: can("front") },
    { href: "/clients", label: state.business.industry && state.business.industry !== "pets" ? "Clients" : "Clients & pets", icon: UsersRound, show: true },
    { href: "/sales", label: "Sales", icon: Receipt, show: can("front") },
    { href: "/marketing", label: "Marketing", icon: Megaphone, show: can("front") },
    { href: "/reviews", label: "Reviews", icon: Star, show: can("front") },
    { href: "/plans", label: state.business.industry && state.business.industry !== "pets" ? "Service plans" : "Yard plans", icon: Repeat, show: care.includes("scoop") && can("front") },
    { href: "/services", label: bakery ? "Menu" : care.includes("event") ? "Catalog" : care.includes("rental") ? "Rentals" : "Services", icon: care.includes("event") ? PartyPopper : care.includes("rental") ? Tent : Scissors, show: can("manage") },
    { href: "/areas", label: "Service areas", icon: MapPinned, show: mobile && can("manage") },
    { href: "/team", label: "Team", icon: Users, show: can("manage") },
    { href: "/schedule", label: "Schedule", icon: Clock, show: true },
    { href: "/forms", label: "Agreements", icon: FileSignature, show: can("manage") },
    { href: "/ai", label: "AI receptionist", icon: Bot, show: can("front") },
    { href: "/reports", label: "Reports", icon: BarChart3, show: can("reports") },
    { href: "/settings", label: "Settings", icon: Settings, show: can("manage") },
  ].filter((n) => n.show);
  const base = `/dashboard/${bid}`;

  return (
    <Ctx.Provider value={{ ...state, can: can as BusinessCtx["can"], reload }}>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-white p-4 md:flex">
          <div className="mb-6 flex items-center gap-2 px-2">
            <div className="grid size-8 place-items-center rounded-lg bg-ink text-white"><PawPrint size={16} /></div>
            <div className="min-w-0"><p className="truncate text-sm font-bold">{state.business.name}</p><p className="text-xs capitalize text-muted">{state.role.replace("_", " ")}</p></div>
          </div>
          <nav className="flex-1 space-y-1">
            {nav.map((n) => {
              const href = base + n.href;
              const on = n.href === "" ? path === base : path.startsWith(href);
              return (
                <Link key={n.href} href={href} className={clsx("flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium", on ? "bg-tint text-ink" : "text-muted hover:bg-tint hover:text-ink")}>
                  <n.icon size={18} /> {n.label}
                </Link>
              );
            })}
          </nav>
          <button onClick={() => { api("POST", "/auth/sign-out").catch(() => {}); session.clear(); router.replace("/login"); }} className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm text-muted hover:bg-tint">
            <LogOut size={18} /> Sign out
          </button>
        </aside>
        <div className="min-w-0 flex-1">
          <nav className="flex gap-1 overflow-x-auto border-b border-line bg-white p-2 md:hidden">
            {nav.map((n) => <Link key={n.href} href={base + n.href} className="whitespace-nowrap rounded-full px-3 py-1.5 text-sm hover:bg-tint">{n.label}</Link>)}
          </nav>
          <main className="mx-auto max-w-6xl p-4 md:p-8">{children}</main>
        </div>
      </div>
    </Ctx.Provider>
  );
}

/** Small fetch hook: data, error, reload. */
export function useApi<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setError(null);
      setData(await api<T>("GET", path));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load.");
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data, error, reload: load, setData };
}
