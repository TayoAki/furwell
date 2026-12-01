"use client";
import clsx from "clsx";
import { MapPin, Search, Star, Truck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { RouteMap } from "@/components/RouteMap";
import { Button, Card, Input, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { money } from "@/lib/format";

const CARE = [["", "All"], ["grooming", "Grooming"], ["boarding", "Boarding"], ["daycare", "Daycare"], ["scoop", "Yard cleanup"]] as const;

/** The Furwell marketplace: find groomers, sitters and scoopers near you. */
export default function Explore() {
  const [where, setWhere] = useState("");
  const [care, setCare] = useState("");
  const [sort, setSort] = useState("best");
  const [mobile, setMobile] = useState(false);
  const [res, setRes] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = async (coords?: { lat: number; lng: number }) => {
    setError(null);
    const q = new URLSearchParams({ sort, ...(care ? { careType: care } : {}), ...(mobile ? { mobileOnly: "true" } : {}), ...(coords ? { lat: String(coords.lat), lng: String(coords.lng) } : where ? { where } : {}) });
    try { setRes(await api("GET", `/public/marketplace/search?${q}`)); } catch (e) { setError(errMsg(e)); }
  };
  useEffect(() => { search(); }, [care, sort, mobile]); // eslint-disable-line react-hooks/exhaustive-deps
  const near = () => navigator.geolocation?.getCurrentPosition((p) => search({ lat: p.coords.latitude, lng: p.coords.longitude }), () => setError("Location is off. Type a ZIP or address instead."));
  const list: any[] = res?.results ?? [];
  return (
    <main className="mx-auto max-w-6xl space-y-5 p-4 py-8">
      <h1 className="font-display text-3xl font-bold">Find pet care near you</h1>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); search(); }}>
        <Input className="min-w-64 flex-1" placeholder="ZIP code or address" value={where} onChange={(e) => setWhere(e.target.value)} />
        <Button type="submit"><Search size={16} /> Search</Button>
        <Button type="button" variant="secondary" onClick={near}><MapPin size={16} /> Near me</Button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        {CARE.map(([v, l]) => <button key={v} onClick={() => setCare(v)} className={clsx("h-9 rounded-full px-4 text-sm", care === v ? "bg-ink text-white" : "border border-line bg-white")}>{l}</button>)}
        <label className="ml-2 flex items-center gap-1.5 text-sm"><input type="checkbox" checked={mobile} onChange={(e) => setMobile(e.target.checked)} /> Comes to me</label>
        <Select className="ml-auto h-9 w-40" value={sort} onChange={(e) => setSort(e.target.value)}><option value="best">Best match</option><option value="distance">Closest</option><option value="rating">Top rated</option><option value="price">Lowest price</option></Select>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
        <div className="space-y-3">
          {res && list.length === 0 && <p className="text-muted">Nobody listed there yet. Try a wider search.</p>}
          {list.map((b) => (
            <Link key={b.slug} href={`/b/${b.slug}?via=marketplace`}>
              <Card className="flex gap-4 p-4 hover:bg-tint">
                <div className="grid size-14 shrink-0 place-items-center rounded-xl bg-ink font-display text-xl text-white">{b.name[0]}</div>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex justify-between gap-2"><p className="text-base font-semibold">{b.name}</p>{b.fromPrice != null && <p className="whitespace-nowrap">from <span className="font-semibold">{money(b.fromPrice)}</span></p>}</div>
                  <p className="flex flex-wrap items-center gap-x-3 text-muted">
                    {b.ratingCount > 0 ? <span className="flex items-center gap-1"><Star size={13} className="fill-ink text-ink" />{b.ratingAvg.toFixed(1)} ({b.ratingCount})</span> : <span>New</span>}
                    {b.comesToYou ? <span className="flex items-center gap-1 text-success"><Truck size={13} /> Comes to you</span> : b.distanceKm != null && <span>{(b.distanceKm * 0.621).toFixed(1)} mi</span>}
                    {b.city && <span>{b.city}</span>}
                  </p>
                  <p className="mt-1 line-clamp-2">{b.description}</p>
                  <p className="mt-1 text-xs capitalize text-muted">{b.careTypes.map((c: string) => (c === "scoop" ? "yard cleanup" : c)).join(" · ")}</p>
                </div>
              </Card>
            </Link>
          ))}
        </div>
        <div className="lg:sticky lg:top-4 lg:self-start">
          <RouteMap className="h-[480px]" points={list.filter((b) => b.lat != null).map((b) => ({ lat: b.lat, lng: b.lng, title: b.name }))} />
        </div>
      </div>
    </main>
  );
}
