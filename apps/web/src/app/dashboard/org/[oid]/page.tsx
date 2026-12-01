"use client";
import { addDaysIso } from "@furwell/core";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card, ErrorText, Field, Input, Modal, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { money } from "@/lib/format";

const today = () => new Date().toISOString().slice(0, 10);
const pct = (v: number | null) => (v == null ? "—" : `${v}%`);

/** Franchise / multi-location rollup: every location's numbers side by side. */
export default function OrgPage() {
  const { oid } = useParams<{ oid: string }>();
  const [from, setFrom] = useState(() => addDaysIso(today(), -29));
  const [to, setTo] = useState(today);
  const [d, setD] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ email: string; role: string } | null>(null);
  useEffect(() => { api("GET", `/orgs/${oid}/summary?from=${from}&to=${to}`).then(setD).catch((e) => setError(errMsg(e))); }, [oid, from, to]);
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><Link href="/dashboard" className="text-sm text-muted underline">All businesses</Link><h1 className="font-display text-2xl font-bold">{d?.org.name ?? "…"}</h1></div>
        <div className="flex gap-2"><Input type="date" className="h-9 w-40" value={from} onChange={(e) => setFrom(e.target.value)} /><Input type="date" className="h-9 w-40" value={to} onChange={(e) => setTo(e.target.value)} />{d?.org.role === "admin" && <Button variant="secondary" onClick={() => setInvite({ email: "", role: "admin" })}>Add person</Button>}</div>
      </div>
      <ErrorText error={error} />
      {d && <>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          {[["Booked", money(d.totals.booked)], ["Collected", money(d.totals.collected)], ["Bookings", d.totals.bookings], ["New clients", d.totals.newClients], ["Recurring / mo", money(d.totals.recurringMrr)]].map(([l, v]) => <Card key={l as string} className="p-4"><p className="text-sm text-muted">{l}</p><p className="mt-1 font-display text-2xl font-bold">{v}</p></Card>)}
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-muted">{["Location", "Booked", "Collected", "Bookings", "New", "Retention", "Rebook", "Utilization", "No-shows", "Rating"].map((h) => <th key={h} className="p-3">{h}</th>)}</tr></thead>
            <tbody>{d.locations.map((l: any) => (
              <tr key={l.id} className="border-t border-line">
                <td className="p-3"><Link href={`/dashboard/${l.id}`} className="font-semibold underline">{l.name}</Link><span className="block text-xs text-muted">{l.city ?? l.kind}</span></td>
                <td className="p-3">{money(l.booked)}</td><td className="p-3">{money(l.collected)}</td><td className="p-3">{l.bookings}</td><td className="p-3">{l.newClients}</td>
                <td className="p-3">{pct(l.retention90)}</td><td className="p-3">{pct(l.rebookRate)}</td><td className="p-3">{pct(l.utilization)}</td><td className="p-3">{pct(l.noShowRate)}</td><td className="p-3">{l.rating ? `${l.rating.toFixed(1)} (${l.reviews})` : "—"}</td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
      </>}
      <Modal open={!!invite} onClose={() => setInvite(null)} title="Add someone to every location">
        {invite && <div className="space-y-3 text-sm">
          <Field label="Email"><Input type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></Field>
          <Field label="Access"><Select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}><option value="admin">Admin: runs every location</option><option value="viewer">Viewer: this rollup only</option></Select></Field>
          <Button className="w-full" disabled={!invite.email.includes("@")} onClick={async () => { try { await api("POST", `/orgs/${oid}/members`, invite); setInvite(null); } catch (e) { setError(errMsg(e)); } }}>Add</Button>
        </div>}
      </Modal>
    </main>
  );
}
