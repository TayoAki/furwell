"use client";
import { addDaysIso } from "@furwell/core";
import { Minus, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, ErrorText, Field, Input, Modal, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { centsFromInput, dollarsForInput, money } from "@/lib/format";

const hm = (m: number | null | undefined) => (m == null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
export const toMin = (v: string) => { if (!v) return null; const [h, m] = v.split(":").map(Number); return (h ?? 0) * 60 + (m ?? 0); };
export { hm };

/** Find a customer or add one on the spot (name and phone are enough on a call). */
export function ClientPicker({ value, onChange }: { value: any | null; onChange: (c: any | null) => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [q, setQ] = useState("");
  const list = useApi(value ? null : `${b}/clients?q=${encodeURIComponent(q)}&limit=6`);
  const [add, setAdd] = useState<{ firstName: string; lastName: string; phone: string; email: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (value) return (
    <div className="flex items-center justify-between rounded-xl bg-tint px-4 py-3">
      <span><span className="font-semibold">{value.firstName} {value.lastName}</span> <span className="text-muted">{value.phone ?? value.email ?? ""}</span></span>
      <button className="text-sm underline" onClick={() => onChange(null)}>Change</button>
    </div>
  );
  if (add) return (
    <div className="space-y-3 rounded-xl border border-line p-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name"><Input autoFocus value={add.firstName} onChange={(e) => setAdd({ ...add, firstName: e.target.value })} /></Field>
        <Field label="Last name"><Input value={add.lastName} onChange={(e) => setAdd({ ...add, lastName: e.target.value })} /></Field>
        <Field label="Mobile"><Input type="tel" value={add.phone} onChange={(e) => setAdd({ ...add, phone: e.target.value })} /></Field>
        <Field label="Email (optional)"><Input type="email" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} /></Field>
      </div>
      <ErrorText error={error} />
      <div className="flex gap-2">
        <Button size="sm" disabled={!add.firstName.trim()} onClick={async () => { setError(null); try { onChange((await api("POST", `${b}/clients`, { firstName: add.firstName.trim(), lastName: add.lastName.trim(), phone: add.phone || null, email: add.email || null })).client); setAdd(null); } catch (e) { setError(errMsg(e)); } }}>Add customer</Button>
        <Button size="sm" variant="secondary" onClick={() => setAdd(null)}>Cancel</Button>
      </div>
    </div>
  );
  return (
    <div className="space-y-2">
      <Field label="Customer"><Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" /></Field>
      <div className="divide-y divide-line rounded-xl border border-line">
        {(list.data?.clients ?? []).map((c: any) => (
          <button key={c.id} onClick={() => onChange(c)} className="flex w-full justify-between px-4 py-2.5 text-left hover:bg-tint">
            <span className="font-semibold">{c.firstName} {c.lastName}</span><span className="text-muted">{c.phone ?? c.email ?? ""}</span>
          </button>
        ))}
        <button onClick={() => setAdd({ firstName: q.split(" ")[0] ?? "", lastName: q.split(" ").slice(1).join(" "), phone: "", email: "" })} className="w-full px-4 py-2.5 text-left font-semibold hover:bg-tint">+ New customer{q ? ` "${q}"` : ""}</button>
      </div>
    </div>
  );
}

/** Rentals over the phone: dates, items with live stock, address → price with delivery → book. */
export function RentalPhoneBooking({ open, onClose, defaultDate, onBooked }: { open: boolean; onClose: () => void; defaultDate: string; onBooked: (date: string) => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [client, setClient] = useState<any | null>(null);
  const [from, setFrom] = useState(defaultDate);
  const [to, setTo] = useState(defaultDate);
  const stock = useApi(open ? `${b}/rentals/stock?from=${from}&to=${to >= from ? to : from}` : null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [waiver, setWaiver] = useState(false);
  const [quote, setQuote] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setFrom(defaultDate); setTo(defaultDate); } }, [open, defaultDate]);
  useEffect(() => { if (client?.address && !address) setAddress(client.address); }, [client, address]);
  const items: any[] = (stock.data?.items ?? []);
  const chosen = Object.entries(cart).filter(([, n]) => n > 0).map(([serviceId, quantity]) => ({ serviceId, quantity }));
  const end = to >= from ? to : from;
  const key = JSON.stringify([from, end, chosen, address, waiver]);
  useEffect(() => {
    setQuote(null);
    if (!chosen.length || address.trim().length < 6) return;
    const t = setTimeout(() => api("POST", `${b}/rentals/quote`, { from, to: end, items: chosen, address: address.trim(), waiver }).then((r) => { setQuote(r.quote); setError(null); }).catch((e) => setError(errMsg(e))), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const book = async () => {
    setBusy(true); setError(null);
    try {
      await api("POST", `${b}/rentals`, { clientId: client.id, from, to: end, items: chosen, address: address.trim(), waiver, notes: notes || undefined });
      setCart({}); setClient(null); setQuote(null); setNotes("");
      onBooked(from);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="New rental" wide>
      <div className="space-y-5 text-sm">
        <ClientPicker value={client} onChange={setClient} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day"><Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></Field>
          <Field label="Last day"><Input type="date" min={from} value={end} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <div className="max-h-64 divide-y divide-line overflow-y-auto rounded-xl border border-line">
          {items.map((i) => {
            const n = cart[i.id] ?? 0;
            return (
              <div key={i.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span><span className="font-semibold">{i.name}</span> <span className="text-muted">{money(i.price)}/day · {i.available} free</span></span>
                <span className="flex items-center gap-2">
                  <button aria-label={`Fewer ${i.name}`} disabled={n === 0} onClick={() => setCart({ ...cart, [i.id]: n - 1 })} className="grid size-7 place-items-center rounded-full border border-line disabled:opacity-30"><Minus size={12} /></button>
                  <span className="w-5 text-center">{n}</span>
                  <button aria-label={`More ${i.name}`} disabled={n >= i.available} onClick={() => setCart({ ...cart, [i.id]: n + 1 })} className="grid size-7 place-items-center rounded-full border border-line disabled:opacity-30"><Plus size={12} /></button>
                </span>
              </div>
            );
          })}
        </div>
        <Field label="Delivery address"><Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="123 Oak St, City, ZIP" /></Field>
        <Field label="Notes for the crew (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <label className="flex items-center gap-2"><input type="checkbox" checked={waiver} onChange={(e) => setWaiver(e.target.checked)} /> Add damage waiver</label>
        {quote && <p className="rounded-xl bg-tint p-3">{money(quote.rental)} rental + {quote.delivery ? money(quote.delivery) : "free"} delivery{quote.waiver ? ` + ${money(quote.waiver)} waiver` : ""} = <b>{money(quote.total)}</b>{quote.deposit ? ` · ${money(quote.deposit)} deposit` : ""}</p>}
        <ErrorText error={error} />
        <Button className="w-full" disabled={!client || !quote || busy} onClick={book}>{busy ? "Booking…" : quote ? `Book rental · ${money(quote.total)}` : "Book rental"}</Button>
      </div>
    </Modal>
  );
}

type Line = { name: string; quantity: number; unitPrice: number; serviceId?: string | null };

/** Line editor shared by phone bookings and quotes: catalog items (at their price) or custom lines. */
export function LineEditor({ lines, onChange, catalog }: { lines: Line[]; onChange: (l: Line[]) => void; catalog: any[] }) {
  const [pick, setPick] = useState("");
  const total = lines.reduce((a, l) => a + Math.round(l.unitPrice * l.quantity), 0);
  return (
    <div className="space-y-2">
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-[1fr_70px_110px_32px] items-center gap-2">
          <Input aria-label="Item" value={l.name} onChange={(e) => onChange(lines.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <Input aria-label="Quantity" type="number" min={1} value={l.quantity} onChange={(e) => onChange(lines.map((x, j) => (j === i ? { ...x, quantity: Math.max(1, Number(e.target.value)) } : x)))} />
          <Input aria-label="Price each" inputMode="decimal" value={dollarsForInput(l.unitPrice)} onChange={(e) => onChange(lines.map((x, j) => (j === i ? { ...x, unitPrice: centsFromInput(e.target.value) } : x)))} />
          <button aria-label="Remove line" onClick={() => onChange(lines.filter((_, j) => j !== i))} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-tint"><Trash2 size={14} /></button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={pick} onChange={(e) => { const s = catalog.find((x) => x.id === e.target.value); if (s) onChange([...lines, { name: s.name, quantity: 1, unitPrice: s.price.medium, serviceId: s.id }]); setPick(""); }} className="max-w-xs">
          <option value="">+ Add from catalog</option>
          {catalog.map((s) => <option key={s.id} value={s.id}>{s.name} · {money(s.price.medium)}</option>)}
        </Select>
        <Button size="sm" variant="secondary" onClick={() => onChange([...lines, { name: "", quantity: 1, unitPrice: 0 }])}>+ Custom line</Button>
        <span className="ml-auto font-semibold">{money(total)}</span>
      </div>
    </div>
  );
}

/** Event jobs over the phone: customer, date (with what's open), items, times, takedown, deposit. */
export function EventPhoneBooking({ open, onClose, defaultDate, onBooked }: { open: boolean; onClose: () => void; defaultDate: string; onBooked: (date: string) => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const services = useApi(open ? `${b}/services` : null);
  const catalog = useMemo(() => (services.data?.services ?? []).filter((s: any) => s.careType === "event" && s.active), [services.data]);
  const [client, setClient] = useState<any | null>(null);
  const [date, setDate] = useState(defaultDate);
  const day = useApi(open ? `${b}/events/days?from=${date}&days=1` : null);
  const [lines, setLines] = useState<Line[]>([]);
  const [from, setFrom] = useState("10:00");
  const [ready, setReady] = useState("13:00");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [takedown, setTakedown] = useState(false);
  const [tdDate, setTdDate] = useState(defaultDate);
  const [tdFrom, setTdFrom] = useState("20:00");
  const [depositPct, setDepositPct] = useState<number>(business.settings?.depositPct ?? 50);
  const [force, setForce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setDate(defaultDate); setTdDate(defaultDate); } }, [open, defaultDate]);
  useEffect(() => { if (client?.address && !address) setAddress(client.address); }, [client, address]);
  const d = day.data?.days?.[0];
  const total = lines.reduce((a, l) => a + Math.round(l.unitPrice * l.quantity), 0);
  const reason: Record<string, string> = { full: "Fully booked that day", blackout: "Marked closed", too_soon: "Inside your notice period", past: "In the past" };
  const book = async () => {
    setBusy(true); setError(null);
    try {
      await api("POST", `${b}/events`, {
        clientId: client.id, date, lines: lines.filter((l) => l.name.trim()), installFromMin: toMin(from), readyByMin: toMin(ready), venueAddress: address.trim() || null,
        notes: notes || undefined, depositPct, takedown: takedown ? { date: tdDate < date ? date : tdDate, fromMin: toMin(tdFrom) } : null, force,
      });
      setLines([]); setClient(null); setNotes(""); setForce(false);
      onBooked(date);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="New job" wide>
      <div className="space-y-5 text-sm">
        <ClientPicker value={client} onChange={setClient} />
        <div className="grid grid-cols-3 gap-3">
          <Field label="Event date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Install from"><Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Ready by"><Input type="time" value={ready} onChange={(e) => setReady(e.target.value)} /></Field>
        </div>
        {d && <p className={d.open ? "text-success" : "text-danger"}>{d.open ? `Open${d.spotsLeft != null ? ` · ${d.spotsLeft} spot${d.spotsLeft === 1 ? "" : "s"} left` : ""}` : reason[d.reason] ?? "Closed"}{!d.open && d.reason !== "past" && <label className="ml-3 inline-flex items-center gap-1.5 text-ink"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Book anyway</label>}</p>}
        <LineEditor lines={lines} onChange={setLines} catalog={catalog} />
        <Field label="Venue address"><Input value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label="Notes (colors, theme, access)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex h-10 items-center gap-2"><input type="checkbox" checked={takedown} onChange={(e) => setTakedown(e.target.checked)} /> Takedown visit</label>
          {takedown && <><Field label="Takedown day"><Input type="date" min={date} value={tdDate < date ? date : tdDate} onChange={(e) => setTdDate(e.target.value)} /></Field><Field label="From"><Input type="time" value={tdFrom} onChange={(e) => setTdFrom(e.target.value)} /></Field></>}
          <Field label="Deposit %"><Input type="number" min={0} max={100} value={depositPct} onChange={(e) => setDepositPct(Number(e.target.value))} className="w-24" /></Field>
        </div>
        <ErrorText error={error} />
        <Button className="w-full" disabled={!client || !lines.some((l) => l.name.trim()) || busy || (d && !d.open && !force)} onClick={book}>{busy ? "Booking…" : `Book job · ${money(total)}${depositPct ? ` (${money(Math.round(total * depositPct / 100))} deposit)` : ""}`}</Button>
      </div>
    </Modal>
  );
}

export const tomorrowOf = (d: string) => addDaysIso(d, 1);
