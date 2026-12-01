"use client";
import { PawPrint } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

const MOOD: Record<string, string> = { great: "Did great! 🐾", good: "Did well", nervous: "Was a little nervous", difficult: "Had a tough time today" };

export default function ReportCard() {
  const { token } = useParams<{ token: string }>();
  const [d, setD] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api("GET", `/public/report-cards/${token}`).then(setD).catch((e) => setError(errMsg(e))); }, [token]);
  if (!d) return <main className="p-10 text-center text-muted">{error ?? "Loading…"}</main>;
  const r = d.reportCard;
  const done = Object.entries(r.checklist as Record<string, boolean>).filter(([, v]) => v).map(([k]) => k);
  return (
    <main className="mx-auto max-w-lg space-y-4 p-4 py-10">
      <p className="text-center text-sm text-muted">{d.business.name}</p>
      <h1 className="text-center font-display text-3xl font-bold">{d.pet?.name ? `${d.pet.name}'s report card` : "Report card"}</h1>
      {r.photos.length > 0 ? <div className="grid grid-cols-2 gap-2">{r.photos.map((p: string) => <img key={p} src={p} alt="" className="aspect-square w-full rounded-xl object-cover" />)}</div> : <div className="grid h-40 place-items-center rounded-xl bg-tint"><PawPrint className="text-muted" /></div>}
      <Card className="space-y-3 p-5">
        {r.mood && <p className="text-lg font-semibold">{MOOD[r.mood]}</p>}
        {done.length > 0 && <p className="text-sm">Today: {done.join(" · ")}</p>}
        {r.notes && <p className="whitespace-pre-wrap text-sm">{r.notes}</p>}
        {r.nextVisitWeeks && <p className="text-sm text-muted">Next visit recommended in {r.nextVisitWeeks} weeks.</p>}
      </Card>
      <a href={`/b/${d.business.slug}`} className="block rounded-full bg-ink py-3 text-center font-semibold text-white">Book the next visit</a>
    </main>
  );
}
