"use client";
import { addDaysIso, DEFAULT_RENTAL_SETTINGS } from "@furwell/core";
import { Check, ChevronLeft, ChevronRight, Navigation, PackageCheck, Truck } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, PageHeader } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { centsFromInput, dollarsForInput, longDate, money, todayIn } from "@/lib/format";
import { industryOf } from "@furwell/core";

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const mins = (v: string) => { const [h, m] = v.split(":").map(Number); return (h ?? 0) * 60 + (m ?? 0); };

/** The day's drop-offs and pickups, in driving order, with one-tap crew steps that text the customer. */
export default function Deliveries() {
  const { business, can, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [date, setDate] = useState(() => todayIn(business.timezone));
  const run = useApi(`${b}/rentals/run?date=${date}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stops: any[] = run.data?.stops ?? [];
  const intake = industryOf("rentals").rental!.intake;
  const label = (k: string, v: string | string[]) => {
    const q = intake.find((x) => x.key === k);
    const one = (x: string) => q?.options?.find((o) => o.value === x)?.label ?? x;
    return `${q?.label.replace(/\?$/, "") ?? k}: ${Array.isArray(v) ? v.map(one).join(", ") : one(v)}`;
  };
  const step = async (id: string, s: string) => {
    setBusy(`${id}:${s}`); setError(null);
    try { await api("POST", `${b}/rentals/${id}/step`, { step: s }); run.reload(); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  const maps = (addr: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}&travelmode=driving`;

  return (
    <>
      <PageHeader title="Deliveries" sub="Drop-offs first, then pickups, each nearest to the last stop. Each step texts the customer."
        actions={<div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" aria-label="Previous day" onClick={() => setDate(addDaysIso(date, -1))}><ChevronLeft size={16} /></Button>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
          <Button variant="secondary" size="sm" aria-label="Next day" onClick={() => setDate(addDaysIso(date, 1))}><ChevronRight size={16} /></Button>
        </div>} />
      <p className="mb-4 text-sm text-muted">{longDate(date)} · {stops.filter((s) => s.type === "delivery").length} drop-offs · {stops.filter((s) => s.type === "pickup").length} pickups</p>
      <ErrorText error={run.error ?? error} />
      {run.data && !stops.length && <Empty>Nothing to deliver or pick up. Confirmed rentals show up here on their first and last day.</Empty>}
      <ol className="space-y-3">
        {stops.map((s, i) => (
          <li key={`${s.appointmentId}:${s.type}`}>
            <Card className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ink font-semibold text-white">{i + 1}</span>
              <div className="min-w-0 flex-1 space-y-1.5 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {s.type === "delivery" ? <Badge tone="dark">Drop-off</Badge> : <Badge>Pickup</Badge>}
                  {s.client ? `${s.client.firstName} ${s.client.lastName}`.trim() : "Customer"} · {s.ref}
                  {s.done && <Badge tone="success">Done</Badge>}
                </p>
                <p>{s.address}</p>
                <p className="text-muted">{s.items.map((x: any) => `${x.quantity > 1 ? `${x.quantity} × ` : ""}${x.name}`).join(", ")}</p>
                {s.details && <p className="text-muted">{Object.entries(s.details).filter(([k, v]) => k !== "notes" && (Array.isArray(v) ? v.length : v)).map(([k, v]) => label(k, v as string | string[])).join(" · ")}</p>}
                {s.notes && <p className="rounded-lg bg-tint p-2">“{s.notes}”</p>}
                {s.type === "delivery" && s.balance > 0 && <p className="font-medium">Collect on delivery: {money(s.balance)}</p>}
              </div>
              <div className="flex flex-wrap gap-2 sm:flex-col">
                {s.address && <a href={maps(s.address)} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3 text-sm font-medium"><Navigation size={14} /> Directions</a>}
                {s.type === "delivery" && !s.done && <>
                  <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => step(s.appointmentId, "on_way")}><Truck size={14} /> On the way</Button>
                  <Button size="sm" disabled={!!busy} onClick={() => step(s.appointmentId, "delivered")}><Check size={14} /> Set up</Button>
                </>}
                {s.type === "pickup" && !s.done && <Button size="sm" disabled={!!busy} onClick={() => step(s.appointmentId, "picked_up")}><PackageCheck size={14} /> Picked up</Button>}
              </div>
            </Card>
          </li>
        ))}
      </ol>
      {can("manage") && <DeliverySettings b={b} current={{ ...DEFAULT_RENTAL_SETTINGS, ...(business.settings?.rental ?? {}) }} onSaved={reload} />}
    </>
  );
}

function DeliverySettings({ b, current, onSaved }: { b: string; current: typeof DEFAULT_RENTAL_SETTINGS; onSaved: () => void }) {
  const [f, setF] = useState(current);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null); setMsg(null);
    try { await api("PUT", `${b}/rentals/settings`, f); setMsg("Saved."); onSaved(); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Card className="mt-10 space-y-4 p-5 text-sm">
      <div><h2 className="font-semibold">Delivery pricing</h2><p className="text-muted">Customers see this at checkout, worked out from your warehouse address.</p></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Flat delivery charge $"><Input inputMode="decimal" value={dollarsForInput(f.deliveryBase)} onChange={(e) => setF({ ...f, deliveryBase: centsFromInput(e.target.value) })} /></Field>
        <Field label="Free miles"><Input type="number" min={0} value={f.deliveryFreeMiles} onChange={(e) => setF({ ...f, deliveryFreeMiles: Number(e.target.value) })} /></Field>
        <Field label="Per mile after that $"><Input inputMode="decimal" value={dollarsForInput(f.deliveryPerMile)} onChange={(e) => setF({ ...f, deliveryPerMile: centsFromInput(e.target.value) })} /></Field>
        <Field label="Farthest you go (miles)" hint="0 = no limit"><Input type="number" min={0} value={f.deliveryMaxMiles} onChange={(e) => setF({ ...f, deliveryMaxMiles: Number(e.target.value) })} /></Field>
        <Field label="Damage waiver %" hint="0 = don't offer it"><Input type="number" min={0} max={50} value={f.damageWaiverPct} onChange={(e) => setF({ ...f, damageWaiverPct: Number(e.target.value) })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Setup from"><Input type="time" value={hm(f.setupFromMin)} onChange={(e) => setF({ ...f, setupFromMin: mins(e.target.value) })} /></Field>
          <Field label="Pickup from"><Input type="time" value={hm(f.pickupFromMin)} onChange={(e) => setF({ ...f, pickupFromMin: mins(e.target.value) })} /></Field>
        </div>
      </div>
      <p className="text-muted">The deposit that holds a date is set in Settings, under Deposit.</p>
      <ErrorText error={error} />
      <div className="flex items-center gap-3"><Button onClick={save}>Save delivery pricing</Button>{msg && <span className="text-success">{msg}</span>}</div>
    </Card>
  );
}
