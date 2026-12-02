"use client";
import { addDaysIso, DEFAULT_EVENT_SETTINGS } from "@furwell/core";
import { Camera, Check, ChevronLeft, ChevronRight, Navigation, PackageCheck, Truck } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, PageHeader } from "@/components/ui";
import { api, errMsg, uploadImage } from "@/lib/api";
import { longDate, money, todayIn } from "@/lib/format";

const LABEL: Record<string, string> = { eventType: "Event", colors: "Colors", size: "Size", budget: "Budget", guests: "Guests", venue: "Venue", option: "Option" };

function Jobs() {
  const { business, can, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const params = useSearchParams();
  const [date, setDate] = useState(() => params.get("date") ?? todayIn(business.timezone));
  const run = useApi(`${b}/events/run?date=${date}`);
  const mats = useApi(`${b}/events/materials?from=${todayIn(business.timezone)}&to=${addDaysIso(todayIn(business.timezone), 27)}`);
  const days = useApi(`${b}/events/days?from=${todayIn(business.timezone)}&days=28`);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const jobs: any[] = run.data?.jobs ?? [];
  const step = async (id: string, s: string, file?: File) => {
    setBusy(`${id}:${s}`); setError(null);
    try {
      const photoUrl = file ? await uploadImage(`${b}/uploads`, file, "business_photo") : undefined;
      await api("POST", `${b}/events/${id}/step`, { step: s, photoUrl });
      run.reload();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  const maps = (addr: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}&travelmode=driving`;
  return (
    <>
      <PageHeader title="Jobs" sub="Installs and takedowns with the job sheet for each. Every step texts the customer."
        actions={<div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" aria-label="Previous day" onClick={() => setDate(addDaysIso(date, -1))}><ChevronLeft size={16} /></Button>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
          <Button variant="secondary" size="sm" aria-label="Next day" onClick={() => setDate(addDaysIso(date, 1))}><ChevronRight size={16} /></Button>
        </div>} />
      <p className="mb-4 text-sm text-muted">{longDate(date)} · {(() => { const i = jobs.filter((j) => j.type === "install").length, t = jobs.filter((j) => j.type === "takedown").length; return `${i} install${i === 1 ? "" : "s"} · ${t} takedown${t === 1 ? "" : "s"}`; })()}</p>
      <ErrorText error={run.error ?? error} />
      {run.data && !jobs.length && <Empty>No jobs on this day.</Empty>}
      <ol className="space-y-3">
        {jobs.map((j) => (
          <li key={j.appointmentId}>
            <Card className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
              <div className="min-w-0 flex-1 space-y-2 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {j.type === "install" ? <Badge tone="dark">Install</Badge> : <Badge>Takedown</Badge>}
                  {j.client ? `${j.client.firstName} ${j.client.lastName}`.trim() : "Customer"} · {j.ref}
                  {j.from && <span className="font-normal text-muted">from {j.from}{j.readyBy ? `, ready by ${j.readyBy}` : ""}</span>}
                  {j.done && <Badge tone="success">Done</Badge>}
                </p>
                <p>{j.venue ? `${j.venue} · ` : ""}{j.address ?? "No address"}{j.client?.phone ? ` · ${j.client.phone}` : ""}</p>
                {j.type === "install" && <p className="text-muted">{j.items.map((x: any) => `${x.quantity > 1 ? `${x.quantity} × ` : ""}${x.name}`).join(", ")}</p>}
                {j.details && <p className="text-muted">{Object.entries(j.details).filter(([, v]) => (Array.isArray(v) ? v.length : v)).map(([k, v]) => `${LABEL[k] ?? k}: ${Array.isArray(v) ? (v as string[]).join(", ") : v}`).join(" · ")}</p>}
                {j.notes && <p className="rounded-lg bg-tint p-2">&ldquo;{j.notes}&rdquo;</p>}
                {(j.photos.length > 0 || j.proofPhotoUrl) && <div className="flex flex-wrap gap-2">
                  {j.photos.map((p: string) => <a key={p} href={p} target="_blank" rel="noreferrer"><img src={p} alt="Inspiration" className="size-20 rounded-lg object-cover" /></a>)}
                  {j.proofPhotoUrl && <a href={j.proofPhotoUrl} target="_blank" rel="noreferrer" className="relative"><img src={j.proofPhotoUrl} alt="Finished install" className="size-20 rounded-lg object-cover ring-2 ring-success" /></a>}
                </div>}
                {j.type === "install" && j.balance > 0 && <p className="font-medium">Balance due: {money(j.balance)}</p>}
              </div>
              <div className="flex flex-wrap gap-2 sm:flex-col">
                {j.address && <a href={maps(j.address)} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3 text-sm font-medium"><Navigation size={14} /> Directions</a>}
                {!j.done && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => step(j.appointmentId, "on_way")}><Truck size={14} /> On the way</Button>}
                {!j.done && (
                  <label className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-3 text-sm font-semibold text-white ${busy ? "opacity-50" : ""}`}>
                    {j.type === "install" ? <Check size={14} /> : <PackageCheck size={14} />} {j.type === "install" ? "Installed" : "Taken down"} <Camera size={13} className="opacity-70" />
                    <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => step(j.appointmentId, j.type === "install" ? "installed" : "taken_down", e.target.files?.[0])} />
                  </label>
                )}
                {!j.done && <button className="text-xs text-muted underline" disabled={!!busy} onClick={() => step(j.appointmentId, j.type === "install" ? "installed" : "taken_down")}>Done without a photo</button>}
              </div>
            </Card>
          </li>
        ))}
      </ol>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <Card className="space-y-3 p-5 text-sm">
          <h2 className="font-semibold">Supplies for the next 4 weeks</h2>
          {!mats.data?.materials?.length ? <p className="text-muted">Nothing to order yet. Add what each item uses under Catalog to get a shopping list.</p> : (
            <>
              <ul className="divide-y divide-line">{mats.data.materials.map((m: any) => <li key={m.item} className="flex justify-between py-1.5"><span>{m.item}</span><span className="font-semibold">{m.quantity}</span></li>)}</ul>
              <p className="text-muted">Order by: {mats.data.jobs.map((j: any) => `${j.client} (${j.date}) by ${j.orderBy}`).join(" · ")}</p>
            </>
          )}
        </Card>
        <Card className="space-y-3 p-5 text-sm">
          <h2 className="font-semibold">Next 4 weeks</h2>
          <div className="grid grid-cols-7 gap-1.5">
            {(days.data?.days ?? []).map((d: any) => (
              <button key={d.date} onClick={() => setDate(d.date)} title={d.reason ?? ""} className={`rounded-lg p-1.5 text-center text-xs ${d.date === date ? "ring-2 ring-ink" : ""} ${d.open ? "bg-white" : d.reason === "full" ? "bg-danger/10 text-danger" : "bg-tint text-muted"}`}>
                <span className="block font-semibold">{Number(d.date.slice(8))}</span>{d.booked > 0 ? `${d.booked} job${d.booked > 1 ? "s" : ""}` : d.reason === "blackout" ? "off" : "·"}
              </button>
            ))}
          </div>
        </Card>
      </div>
      {can("manage") && <EventSettings b={b} current={{ ...DEFAULT_EVENT_SETTINGS, ...(business.settings?.events ?? {}) }} onSaved={() => { reload(); days.reload(); }} />}
    </>
  );
}

function EventSettings({ b, current, onSaved }: { b: string; current: typeof DEFAULT_EVENT_SETTINGS; onSaved: () => void }) {
  const [f, setF] = useState({ ...current, blackout: current.blackoutDates.join(", ") });
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null); setMsg(null);
    const { blackout, ...rest } = f;
    try { await api("PUT", `${b}/events/settings`, { ...rest, blackoutDates: blackout.split(/[\s,]+/).filter(Boolean) }); setMsg("Saved."); onSaved(); } catch (e) { setError(errMsg(e)); }
  };
  const num = (k: keyof typeof f) => ({ type: "number", min: 0, value: f[k] as number, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) }) });
  return (
    <Card className="mt-10 space-y-4 p-5 text-sm">
      <div><h2 className="font-semibold">Booking limits and payments</h2><p className="text-muted">Applies to website bookings and accepted quotes. Staff can book past the limit.</p></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Installs per day" hint="0 = no limit"><Input {...num("maxJobsPerDay")} /></Field>
        <Field label="Days of notice"><Input {...num("leadDays")} /></Field>
        <Field label="Quotes valid for (days)"><Input {...num("quoteValidDays")} /></Field>
        <Field label="Balance due (days before)"><Input {...num("balanceDueDays")} /></Field>
        <Field label="Order supplies (days before)"><Input {...num("materialsLeadDays")} /></Field>
        <label className="flex items-end gap-2 pb-2"><input type="checkbox" checked={f.nonRefundableDeposit} onChange={(e) => setF({ ...f, nonRefundableDeposit: e.target.checked })} /> Deposit is non-refundable</label>
      </div>
      <Field label="Closed dates" hint="YYYY-MM-DD, separated by commas"><Input value={f.blackout} onChange={(e) => setF({ ...f, blackout: e.target.value })} placeholder="2026-12-24, 2026-12-25" /></Field>
      <ErrorText error={error} />
      <div className="flex items-center gap-3"><Button onClick={save}>Save</Button>{msg && <span className="text-success">{msg}</span>}</div>
    </Card>
  );
}

export default function JobsPage() {
  return <Suspense><Jobs /></Suspense>;
}
