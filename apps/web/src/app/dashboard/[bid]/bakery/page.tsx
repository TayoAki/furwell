"use client";
import { DEFAULT_RENTAL_SETTINGS } from "@furwell/core";
import clsx from "clsx";
import { Copy, Printer } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { hm, toMin } from "@/components/phone-booking";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { centsFromInput, dollarsForInput, money } from "@/lib/format";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Pickup and delivery times, payments, tax, delivery pricing, cottage food rules, labels and the calendar feed. */
export default function BakerySettings() {
  const { business, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const cfg = useApi(`${b}/bakery/settings`);
  const wins = useApi(`${b}/bakery/windows`);
  const [win, setWin] = useState<any | null>(null);
  const [f, setF] = useState<any | null>(null);
  const [del, setDel] = useState({ ...DEFAULT_RENTAL_SETTINGS, ...(business.settings?.rental ?? {}) });
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (cfg.data && !f) setF({ ...cfg.data.settings, taxText: cfg.data.settings.taxRates.map((r: any) => `${r.zip} ${r.pct}`).join("\n") }); }, [cfg.data, f]);
  if (!cfg.data || !f) return <p className="text-muted">Loading…</p>;
  const { presets, sales, icalUrl } = cfg.data;
  const save = async (extra: any = {}) => {
    setError(null); setMsg(null);
    try {
      const taxRates = String(f.taxText ?? "").split("\n").map((l: string) => l.trim().split(/[\s,]+/)).filter((x: string[]) => x[0]).map(([zip, pct]: string[]) => ({ zip: zip!, pct: Number(pct) }));
      const { taxText: _t, icalToken: _i, ...rest } = f;
      await api("PUT", `${b}/bakery/settings`, { ...rest, taxRates, ...extra });
      if (f.deliveryEnabled) await api("PUT", `${b}/rentals/settings`, { deliveryBase: del.deliveryBase, deliveryFreeMiles: del.deliveryFreeMiles, deliveryPerMile: del.deliveryPerMile, deliveryMaxMiles: del.deliveryMaxMiles });
      setMsg("Saved."); cfg.reload(); reload(); setF(null);
    } catch (e) { setError(errMsg(e)); }
  };
  const pick = (code: string) => { const p = presets.find((x: any) => x.code === code); setF({ ...f, state: code, labelStatement: f.labelStatement || p?.statement || "", salesCap: f.salesCap || p?.salesCap || 0, labelDate: p?.dateRequired ?? f.labelDate }); };
  const preset = presets.find((x: any) => x.code === f.state);
  return (
    <>
      <PageHeader title="Pickup times & labels" sub="When customers can pick up, how they pay, and what goes on your labels." />
      <ErrorText error={cfg.error ?? error} />

      <Card className="mb-6 p-5 text-sm">
        <div className="mb-3 flex items-center justify-between"><div><h2 className="font-semibold">Pickup and delivery times</h2><p className="text-muted">Orders close a set number of hours before each time. A cap limits orders per time.</p></div>
          <Button size="sm" onClick={() => setWin({ name: "", location: "", weekdays: [6], startMin: 540, endMin: 720, capacity: 0, cutoffHours: 24, delivery: false, dropsOnly: false, active: true })}>Add a time</Button></div>
        <div className="divide-y divide-line">{(wins.data?.windows ?? []).map((w: any) => (
          <button key={w.id} onClick={() => setWin(w)} className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-tint">
            <span><b>{w.name}</b> {w.delivery && <Badge tone="dark">Delivery</Badge>} {w.dropsOnly && <Badge>Drops only</Badge>} {!w.active && <Badge tone="danger">off</Badge>}
              <span className="block text-muted">{w.weekdays.map((d: number) => DAYS[d]).join(", ")} · {hm(w.startMin)}–{hm(w.endMin)}{w.location ? ` · ${w.location}` : ""}</span></span>
            <span className="text-right text-muted">closes {w.cutoffHours}h before{w.capacity ? ` · ${w.capacity} max` : ""}</span>
          </button>
        ))}</div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-5 text-sm">
          <h2 className="font-semibold">Payments</h2>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.payInFull} onChange={(e) => setF({ ...f, payInFull: e.target.checked })} /> Menu orders are paid in full when placed</label>
          {!f.payInFull && <p className="text-muted">Customers pay the deposit ({business.settings?.depositPct ?? 0}%, set in Settings) and the rest at pickup.</p>}
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.tipsEnabled} onChange={(e) => setF({ ...f, tipsEnabled: e.target.checked })} /> Ask for a tip at checkout</label>
          <Field label="Service fee %" hint="Added to the customer's order to cover card fees. 0 = off."><Input type="number" min={0} max={10} step="0.1" value={f.serviceFeePct} onChange={(e) => setF({ ...f, serviceFeePct: Number(e.target.value) })} className="w-28" /></Field>
          <Field label="Sales tax %" hint="Your default rate, used for pickup at your address."><Input type="number" min={0} max={20} step="0.001" value={f.taxPct} onChange={(e) => setF({ ...f, taxPct: Number(e.target.value) })} className="w-28" /></Field>
          <Field label="Rates by ZIP" hint={'One per line: a ZIP or the start of one, then the rate. "787 8.25" covers every ZIP starting 787.'}><Textarea value={f.taxText} onChange={(e) => setF({ ...f, taxText: e.target.value })} placeholder={"787 8.25\n78664 8.25"} /></Field>
        </Card>

        <Card className="space-y-4 p-5 text-sm">
          <h2 className="font-semibold">Delivery</h2>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.deliveryEnabled} onChange={(e) => setF({ ...f, deliveryEnabled: e.target.checked })} /> Offer local delivery</label>
          {f.deliveryEnabled && <>
            <p className="text-muted">Add a delivery time above (tick &ldquo;Delivery&rdquo;). The fee is worked out from your kitchen address.</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Flat charge $"><Input inputMode="decimal" value={dollarsForInput(del.deliveryBase)} onChange={(e) => setDel({ ...del, deliveryBase: centsFromInput(e.target.value) })} /></Field>
              <Field label="Free miles"><Input type="number" min={0} value={del.deliveryFreeMiles} onChange={(e) => setDel({ ...del, deliveryFreeMiles: Number(e.target.value) })} /></Field>
              <Field label="Per mile after $"><Input inputMode="decimal" value={dollarsForInput(del.deliveryPerMile)} onChange={(e) => setDel({ ...del, deliveryPerMile: centsFromInput(e.target.value) })} /></Field>
              <Field label="Farthest (miles)"><Input type="number" min={0} value={del.deliveryMaxMiles} onChange={(e) => setDel({ ...del, deliveryMaxMiles: Number(e.target.value) })} /></Field>
            </div>
          </>}
          <h2 className="pt-2 font-semibold">Calendar feed</h2>
          <p className="text-muted">Subscribe in Google Calendar, Apple Calendar or Outlook to see every order.</p>
          {icalUrl && <div className="flex gap-2"><Input readOnly value={icalUrl} /><Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(icalUrl)}><Copy size={14} /></Button></div>}
          <button className="text-xs underline" onClick={() => save({ resetIcal: true })}>Make a new link (the old one stops working)</button>
        </Card>
      </div>

      <Card className="mt-6 space-y-4 p-5 text-sm">
        <div className="flex items-start justify-between gap-4"><div><h2 className="font-semibold">Cottage food and labels</h2><p className="text-muted">Starting points from your state&apos;s guidance. Rules change and vary by product; confirm yours with your state before relying on them.</p></div>
          <Link href={`/dashboard/${business.id}/labels`} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line px-3 font-semibold"><Printer size={14} /> Print labels</Link></div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.cottage} onChange={(e) => setF({ ...f, cottage: e.target.checked })} /> I sell under my state&apos;s cottage food law (home kitchen)</label>
        {f.cottage && <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="State"><Select value={presets.some((p: any) => p.code === f.state) || !f.state ? f.state : "XX"} onChange={(e) => pick(e.target.value)}><option value="">Choose…</option>{presets.map((p: any) => <option key={p.code} value={p.code}>{p.name}</option>)}<option value="XX">Another state (enter your own)</option></Select></Field>
            <Field label="Yearly sales cap $" hint="0 = don't track."><Input inputMode="decimal" value={dollarsForInput(f.salesCap)} onChange={(e) => setF({ ...f, salesCap: centsFromInput(e.target.value) })} /></Field>
            <label className="flex items-end gap-2 pb-2"><input type="checkbox" checked={f.labelDate} onChange={(e) => setF({ ...f, labelDate: e.target.checked })} /> Print the date made</label>
          </div>
          <Field label="Statement your labels must carry" hint={preset?.statement ? "Filled in from your state's guidance." : "Enter the exact wording your state requires."}><Textarea value={f.labelStatement} onChange={(e) => setF({ ...f, labelStatement: e.target.value })} /></Field>
          {preset && (
            <ul className="space-y-1 text-muted">
              {preset.inStateOnly && <li>• Sales within {preset.name} only: Furwell doesn&apos;t offer shipping.</li>}
              {preset.wholesale === false && <li>• Direct to customers only: no selling to stores or cafes.</li>}
              {preset.dateRequired && <li>• Labels must show the date it was made.</li>}
              <li>• Source: <a className="underline" href={preset.source} target="_blank" rel="noreferrer">{new URL(preset.source).hostname}</a></li>
            </ul>
          )}
          {sales.cap > 0 && (
            <div>
              <div className="flex justify-between"><span>Sales in {sales.year}</span><span className="font-semibold">{money(sales.sales)} of {money(sales.cap)}</span></div>
              <div className="mt-1 h-2 rounded-full bg-tint"><div className={clsx("h-2 rounded-full", (sales.pct ?? 0) >= 100 ? "bg-danger" : (sales.pct ?? 0) >= 80 ? "bg-warning" : "bg-success")} style={{ width: `${Math.min(100, sales.pct ?? 0)}%` }} /></div>
              <p className="mt-1 text-muted">We&apos;ll alert you at 80% and 100%.</p>
            </div>
          )}
        </>}
      </Card>

      <div className="mt-6 flex items-center gap-3"><Button onClick={() => save()}>Save</Button>{msg && <span className="text-success">{msg}</span>}</div>
      {win && <WindowModal b={b} value={win} onClose={() => setWin(null)} onSaved={() => { setWin(null); wins.reload(); }} />}
    </>
  );
}

function WindowModal({ b, value, onClose, onSaved }: { b: string; value: any; onClose: () => void; onSaved: () => void }) {
  const [w, setW] = useState({ ...value, start: hm(value.startMin), end: hm(value.endMin) });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const { id, businessId: _b, start, end, sort: _s, ...rest } = w;
    try { await api(id ? "PATCH" : "POST", id ? `${b}/bakery/windows/${id}` : `${b}/bakery/windows`, { ...rest, startMin: toMin(start), endMin: toMin(end) }); onSaved(); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Modal open onClose={onClose} title={w.id ? `Edit ${w.name}` : "New pickup time"}>
      <div className="space-y-4 text-sm">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name"><Input value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} placeholder="Saturday pickup" /></Field>
          <Field label="Where"><Input value={w.location} onChange={(e) => setW({ ...w, location: e.target.value })} placeholder="Porch pickup" /></Field>
        </div>
        <fieldset><legend className="mb-2 font-medium">Days</legend><div className="flex flex-wrap gap-1.5">{DAYS.map((d, i) => { const on = w.weekdays.includes(i); return <button key={d} type="button" onClick={() => setW({ ...w, weekdays: on ? w.weekdays.filter((x: number) => x !== i) : [...w.weekdays, i].sort() })} className={clsx("h-9 w-12 rounded-full border text-xs font-semibold", on ? "border-ink bg-ink text-white" : "border-line")}>{d}</button>; })}</div></fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From"><Input type="time" value={w.start} onChange={(e) => setW({ ...w, start: e.target.value })} /></Field>
          <Field label="To"><Input type="time" value={w.end} onChange={(e) => setW({ ...w, end: e.target.value })} /></Field>
          <Field label="Orders close (hours before)"><Input type="number" min={0} value={w.cutoffHours} onChange={(e) => setW({ ...w, cutoffHours: Number(e.target.value) })} /></Field>
          <Field label="Most orders" hint="0 = no limit"><Input type="number" min={0} value={w.capacity} onChange={(e) => setW({ ...w, capacity: Number(e.target.value) })} /></Field>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={w.delivery} onChange={(e) => setW({ ...w, delivery: e.target.checked })} /> This is a delivery time</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={w.dropsOnly} onChange={(e) => setW({ ...w, dropsOnly: e.target.checked })} /> Only for drops (not the everyday menu)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={w.active} onChange={(e) => setW({ ...w, active: e.target.checked })} /> On</label>
        <ErrorText error={error} />
        <Button className="w-full" disabled={!w.name || !w.weekdays.length} onClick={save}>Save</Button>
      </div>
    </Modal>
  );
}
