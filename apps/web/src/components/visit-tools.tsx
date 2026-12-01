"use client";
import { useEffect, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, ErrorText, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { api, errMsg, uploadImage } from "@/lib/api";
import { centsFromInput, money } from "@/lib/format";

/** POS: services + retail, package credits and member perks, tax, tip, then cash / card on file / pay link. */
export function CheckoutModal({ appt, open, onClose, onDone }: { appt: any; open: boolean; onClose: () => void; onDone: () => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const products = useApi(open ? `${b}/products` : null);
  const readers = useApi(open ? `${b}/terminal/readers` : null);
  const [lines, setLines] = useState<{ productId: string; qty: number }[]>([]);
  const [tip, setTip] = useState("");
  const [discount, setDiscount] = useState("");
  const [usePackage, setUsePackage] = useState(true);
  const [promo, setPromo] = useState("");
  const [gift, setGift] = useState("");
  const [bill, setBill] = useState<any | null>(null);
  const [done, setDone] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const payload = { products: lines, tip: centsFromInput(tip), discount: centsFromInput(discount), usePackage, ...(promo.trim().length >= 2 ? { promoCode: promo.trim() } : {}) };
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => api("POST", `${b}/appointments/${appt.id}/bill`, payload).then((x) => { setBill(x); setError(null); }).catch((e) => setError(errMsg(e))), 250);
    return () => clearTimeout(t);
  }, [open, JSON.stringify(payload)]); // eslint-disable-line react-hooks/exhaustive-deps
  const pay = async (method: string, readerId?: string) => {
    setBusy(true); setError(null);
    try {
      let r = await api("POST", `${b}/appointments/${appt.id}/checkout`, { ...payload, method, readerId, ...(method === "gift_card" ? { giftCode: gift } : {}) });
      if (r.status === "partial") { setDone({ ...r, partial: true }); return; }
      // Card reader: wait for the customer to tap/insert, polling Stripe for up to 2 minutes.
      for (let i = 0; r.onReader && r.status !== "paid" && i < 60; i++) {
        setDone({ ...r, waiting: true });
        await new Promise((ok) => setTimeout(ok, 2000));
        const x = await api("POST", `${b}/invoices/${r.invoice.id}/refresh`, {});
        r = { ...r, invoice: x.invoice, status: x.invoice.status === "paid" ? "paid" : "pending" };
      }
      setDone(r); if (r.status === "paid") onDone();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  const all: any[] = (products.data?.products ?? []).filter((p: any) => p.active);
  const sub = bill?.subtotal ?? appt.subtotal;
  return (
    <Modal open={open} onClose={onClose} title={`Checkout · ${appt.client?.firstName ?? ""} ${appt.client?.lastName ?? ""}`} wide>
      {done ? (
        <div className="space-y-3 text-center text-sm">
          {done.partial ? (
            <div className="space-y-2"><p className="font-semibold">Gift card used up. {money(done.remaining)} still due.</p>
              <div className="flex justify-center gap-2"><Button variant="secondary" onClick={async () => { await api("POST", `${b}/invoices/${done.invoice.id}/pay`, { method: "cash" }); setDone({ ...done, partial: false, status: "paid" }); onDone(); }}>Rest in cash</Button><Button variant="secondary" onClick={async () => { const r = await api("POST", `${b}/invoices/${done.invoice.id}/pay`, { method: "card_link" }); setDone({ ...r, partial: false }); }}>Send pay link</Button></div></div>
          ) : done.status === "paid" ? <p className="text-lg font-semibold text-success">Paid {money(done.invoice.total)} · invoice #{done.invoice.number}</p> : done.onReader ? (
            <p className="text-lg font-semibold">{busy ? "Waiting for the card on the reader…" : "The reader didn't get a card in time. Try again or pick another method."}</p>
          ) : (
            <>
              <p className="font-semibold">Payment link ready</p>
              <p className="break-all rounded-lg bg-tint p-3">{done.payUrl}</p>
              <Button onClick={() => navigator.clipboard.writeText(done.payUrl)}>Copy link</Button>
            </>
          )}
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <Card className="divide-y divide-line">
            {(bill?.lines ?? []).map((l: any, i: number) => <div key={i} className="flex justify-between px-4 py-2"><span>{l.name}{l.qty > 1 ? ` × ${l.qty}` : ""}</span><span>{money(l.amount)}</span></div>)}
            {bill && <>
              {bill.discount > 0 && <div className="flex justify-between px-4 py-2 text-success"><span>Discount{bill.memberDiscount ? " (incl. membership)" : ""}</span><span>−{money(bill.discount)}</span></div>}
              {bill.tax > 0 && <div className="flex justify-between px-4 py-2"><span>Tax</span><span>{money(bill.tax)}</span></div>}
              {bill.tip > 0 && <div className="flex justify-between px-4 py-2"><span>Tip</span><span>{money(bill.tip)}</span></div>}
              {bill.alreadyPaid > 0 && <div className="flex justify-between px-4 py-2"><span>Deposit paid</span><span>−{money(bill.alreadyPaid)}</span></div>}
              <div className="flex justify-between px-4 py-2 text-base font-semibold"><span>Due</span><span>{money(bill.due)}</span></div>
            </>}
          </Card>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Add retail">
              <Select value="" onChange={(e) => e.target.value && setLines((l) => { const x = l.find((y) => y.productId === e.target.value); return x ? l.map((y) => (y === x ? { ...y, qty: y.qty + 1 } : y)) : [...l, { productId: e.target.value, qty: 1 }]; })}>
                <option value="">Choose…</option>{all.map((p) => <option key={p.id} value={p.id} disabled={p.stock <= 0}>{p.name} · {money(p.price)}{p.stock <= 0 ? " (out)" : ""}</option>)}
              </Select>
            </Field>
            <Field label="Tip $"><Input inputMode="decimal" value={tip} onChange={(e) => setTip(e.target.value)} /></Field>
            <Field label="Discount $"><Input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Promo code"><Input value={promo} onChange={(e) => setPromo(e.target.value.toUpperCase())} placeholder="Optional" /></Field>
            <Field label="Gift card code"><Input value={gift} onChange={(e) => setGift(e.target.value.toUpperCase())} placeholder="ABCD-EFGH-JKLM" /></Field>
          </div>
          <div className="flex flex-wrap gap-2">{[15, 20, 25].map((p) => <Button key={p} size="sm" variant="secondary" onClick={() => setTip(String(Math.round(sub * p) / 10000))}>{p}% tip</Button>)}
            {lines.length > 0 && <Button size="sm" variant="ghost" onClick={() => setLines([])}>Clear retail</Button>}
            <label className="ml-auto flex items-center gap-2"><input type="checkbox" checked={usePackage} onChange={(e) => setUsePackage(e.target.checked)} /> Use package credits</label></div>
          <ErrorText error={error} />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Button disabled={busy || !bill?.cardOnFile} onClick={() => pay("card_on_file")} title={bill?.cardOnFile ? "" : "No card saved for this client"}>{bill?.cards?.[0] ? `Card •••• ${bill.cards[0].last4}` : "Card on file"}</Button>
            {(readers.data?.readers ?? []).map((r: any) => <Button key={r.id} disabled={busy || r.status !== "online"} onClick={() => pay("terminal", r.id)}>{`Reader: ${r.label}`}</Button>)}
            <Button variant="secondary" disabled={busy} onClick={() => pay("card_link")}>Text a pay link</Button>
            {gift.replace(/-/g, "").length >= 12 && <Button disabled={busy} onClick={() => pay("gift_card")}>Gift card</Button>}
            <Button variant="secondary" disabled={busy} onClick={() => pay("cash")}>Cash</Button>
            <Button variant="secondary" disabled={busy} onClick={() => pay("check")}>Check</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

const CHECKS = ["Bath", "Haircut", "Nails", "Ears cleaned", "Teeth brushed", "Anal glands", "De-shed"];

/** Report card ("pupdate"): photos, mood, what was done, when to come back. Texted to the client as a link. */
export function ReportCardModal({ appt, open, onClose }: { appt: any; open: boolean; onClose: () => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [f, setF] = useState({ petId: appt.pets[0]?.id ?? "", mood: "great", notes: "", checklist: {} as Record<string, boolean>, nextVisitWeeks: "6", photos: [] as string[] });
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const add = async (file: File) => { setBusy(true); try { const u = await uploadImage(`${b}/uploads`, file, "report_card"); setF((x) => ({ ...x, photos: [...x.photos, u] })); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); } };
  const send = async () => {
    setBusy(true); setError(null);
    try { const r = await api("POST", `${b}/appointments/${appt.id}/report-card`, { ...f, petId: f.petId || null, nextVisitWeeks: f.nextVisitWeeks ? Number(f.nextVisitWeeks) : null }); setUrl(r.url); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Report card" wide>
      {url ? <div className="space-y-3 text-center text-sm"><p className="font-semibold text-success">Sent to the client.</p><a className="underline" href={url} target="_blank" rel="noreferrer">Open report card</a></div> : (
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-3 gap-3">
            {appt.pets.length > 1 && <Field label="Pet"><Select value={f.petId} onChange={(e) => setF({ ...f, petId: e.target.value })}>{appt.pets.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>}
            <Field label="How they did"><Select value={f.mood} onChange={(e) => setF({ ...f, mood: e.target.value })}><option value="great">Great</option><option value="good">Good</option><option value="nervous">A little nervous</option><option value="difficult">Had a tough time</option></Select></Field>
            <Field label="Come back in (weeks)"><Input type="number" min={1} max={52} value={f.nextVisitWeeks} onChange={(e) => setF({ ...f, nextVisitWeeks: e.target.value })} /></Field>
          </div>
          <div className="flex flex-wrap gap-3">{CHECKS.map((c) => <label key={c} className="flex items-center gap-1.5"><input type="checkbox" checked={!!f.checklist[c]} onChange={(e) => setF({ ...f, checklist: { ...f.checklist, [c]: e.target.checked } })} />{c}</label>)}</div>
          <Field label="Notes for the owner"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Did great on the table! Slight redness behind the left ear, keep an eye on it." /></Field>
          <div className="flex flex-wrap items-center gap-2">
            {f.photos.map((p) => <img key={p} src={p} alt="" className="size-16 rounded-lg object-cover" />)}
            <label className="grid size-16 cursor-pointer place-items-center rounded-lg border border-dashed border-line-strong text-xs text-muted">+ Photo<input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && add(e.target.files[0])} /></label>
          </div>
          <ErrorText error={error} />
          <Button className="w-full" disabled={busy} onClick={send}>{busy ? "Working…" : "Send report card"}</Button>
        </div>
      )}
    </Modal>
  );
}
