"use client";
import { priceOptions, type Chosen } from "@furwell/core";
import { useEffect, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { ClientPicker } from "@/components/phone-booking";
import { Button, ErrorText, Field, Input, Modal, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { money } from "@/lib/format";

/** Phone orders: customer, pickup time (staff can go past full), items with options. */
export function PhoneOrder({ open, onClose, defaultDate, onDone }: { open: boolean; onClose: () => void; defaultDate: string; onDone: (date: string) => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const services = useApi(open ? `${b}/services` : null);
  const menu: any[] = (services.data?.services ?? []).filter((s: any) => s.careType === "event" && s.active && !s.customQuote);
  const [client, setClient] = useState<any | null>(null);
  const [date, setDate] = useState(defaultDate);
  const times = useApi(open ? `${b}/bakery/times?from=${date}&days=1` : null);
  const [windowId, setWindowId] = useState("");
  const [lines, setLines] = useState<{ serviceId: string; quantity: number; chosen: Chosen }[]>([]);
  const [notes, setNotes] = useState("");
  const [address, setAddress] = useState("");
  const [force, setForce] = useState(false);
  const [quote, setQuote] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const slots: any[] = times.data?.times ?? [];
  const slot = slots.find((s) => s.windowId === windowId);
  useEffect(() => { if (open) setDate(defaultDate); }, [open, defaultDate]);
  const key = JSON.stringify([date, windowId, lines, address, force]);
  useEffect(() => {
    setQuote(null);
    if (!windowId || !lines.length) return;
    const t = setTimeout(() => api("POST", `${b}/bakery/cart`, { date, windowId, items: lines, fulfillment: slot?.delivery ? "delivery" : "pickup", address: slot?.delivery ? address : undefined, force }).then((r) => { setQuote(r.quote); setError(null); }).catch((e) => setError(errMsg(e))), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const place = async () => {
    setError(null);
    try {
      await api("POST", `${b}/bakery/orders`, { clientId: client.id, date, windowId, items: lines, fulfillment: slot?.delivery ? "delivery" : "pickup", address: slot?.delivery ? address : undefined, notes: notes || undefined, force });
      setLines([]); setClient(null); setNotes(""); setForce(false);
      onDone(date);
    } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Modal open={open} onClose={onClose} title="New order" wide>
      <div className="space-y-5 text-sm">
        <ClientPicker value={client} onChange={setClient} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Day"><Input type="date" value={date} onChange={(e) => { setDate(e.target.value); setWindowId(""); }} /></Field>
          <Field label="Time"><Select value={windowId} onChange={(e) => setWindowId(e.target.value)}><option value="">Pick…</option>{slots.map((s) => <option key={s.windowId} value={s.windowId}>{s.name} · {s.label}{s.open ? "" : ` (${s.reason})`}</option>)}</Select></Field>
        </div>
        {slot && !slot.open && <label className="flex items-center gap-2 text-danger"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> This time is {slot.reason}. Take the order anyway</label>}
        {slot?.delivery && <Field label="Delivery address"><Input value={address} onChange={(e) => setAddress(e.target.value)} /></Field>}
        <div className="space-y-3">
          {lines.map((l, i) => {
            const s = menu.find((m) => m.id === l.serviceId);
            const o = s ? priceOptions(s.options ?? [], s.rules ?? [], l.chosen) : null;
            return (
              <div key={i} className="space-y-2 rounded-xl border border-line p-3">
                <div className="flex items-center justify-between gap-2"><b>{s?.name}</b>
                  <span className="flex items-center gap-2"><Input aria-label="Quantity" type="number" min={1} value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: Math.max(1, Number(e.target.value)) } : x)))} className="w-16" />
                    <button className="text-muted underline" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></span></div>
                {(s?.options ?? []).map((g: any) => (
                  <Select key={g.key} aria-label={g.name} value={(l.chosen[g.key] as string) ?? ""} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, chosen: { ...x.chosen, [g.key]: e.target.value } } : x)))}>
                    <option value="">{g.name}{g.required ? "" : " (optional)"}</option>{g.choices.map((c: any) => <option key={c.key} value={c.key}>{c.label}{c.price ? ` (${c.price > 0 ? "+" : "−"}${money(Math.abs(c.price))})` : ""}</option>)}
                  </Select>
                ))}
                {o && !o.ok && <p className="text-danger">{o.error}</p>}
              </div>
            );
          })}
          <Select value="" onChange={(e) => { const s = menu.find((m) => m.id === e.target.value); if (s) setLines([...lines, { serviceId: s.id, quantity: 1, chosen: Object.fromEntries((s.options ?? []).filter((g: any) => g.required && !g.multi).map((g: any) => [g.key, g.choices[0].key])) }]); }}>
            <option value="">+ Add an item</option>{menu.map((m) => <option key={m.id} value={m.id}>{m.name} · {money(m.price.medium)}</option>)}
          </Select>
        </div>
        <Field label="Notes (inscription, allergies…)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {quote && <p className="rounded-xl bg-tint p-3">Items {money(quote.subtotal)}{quote.delivery ? ` + delivery ${money(quote.delivery)}` : ""}{quote.tax ? ` + tax ${money(quote.tax)}` : ""} = <b>{money(quote.total)}</b></p>}
        <ErrorText error={error} />
        <Button className="w-full" disabled={!client || !windowId || !quote} onClick={place}>Place order{quote ? ` · ${money(quote.total)}` : ""}</Button>
      </div>
    </Modal>
  );
}

