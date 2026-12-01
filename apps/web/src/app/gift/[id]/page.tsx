"use client";
import { Gift } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { money } from "@/lib/format";

/** Printable gift card. */
export default function GiftCardPage() {
  const { id } = useParams<{ id: string }>();
  const [g, setG] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api("GET", `/public/gift-cards/${id}`).then(setG).catch((e) => setError(errMsg(e))); }, [id]);
  if (!g) return <main className="p-10 text-center text-muted">{error ?? "Loading…"}</main>;
  return (
    <main className="mx-auto max-w-md space-y-6 p-6 py-12 text-center">
      <div className="space-y-3 rounded-3xl bg-ink p-8 text-white print:border print:bg-white print:text-ink">
        <Gift className="mx-auto" size={36} />
        <p className="text-sm opacity-80">{g.business.name} gift card</p>
        <p className="font-display text-5xl font-bold">{money(g.initial)}</p>
        {g.recipientName && <p>for {g.recipientName}</p>}
        {g.message && <p className="italic opacity-90">“{g.message}”</p>}
        <p className="pt-2 font-mono text-xl tracking-widest">{g.code}</p>
        {g.balance !== g.initial && <p className="text-sm opacity-80">Balance {money(g.balance)}</p>}
        {g.status === "void" && <p className="font-semibold">This card was cancelled.</p>}
      </div>
      <div className="flex justify-center gap-2 print:hidden">
        <Button onClick={() => window.print()}>Print</Button>
        <a href={`/b/${g.business.slug}`} className="inline-flex h-9 items-center rounded-lg border border-line px-4 text-sm">Book with it</a>
      </div>
    </main>
  );
}
