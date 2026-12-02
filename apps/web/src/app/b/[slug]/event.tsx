"use client";
import clsx from "clsx";
import { Check, Minus, PartyPopper, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { StripePay } from "@/components/stripe-pay";
import { Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { api, ApiError, errMsg, session } from "@/lib/api";
import { longDate, money } from "@/lib/format";
import { stripeKey } from "@/lib/public-config";

/** Event businesses: book set items (bouquets, balloon boxes) for a date; custom work goes to the quote form. */
export function EventBooking({ page, initialDate }: { page: any; initialDate?: string | null }) {
  const b = page.business;
  const slug: string = b.slug;
  const [items, setItems] = useState<any[]>([]);
  const [date, setDate] = useState(initialDate ?? "");
  const [day, setDay] = useState<{ open: boolean; reason?: string } | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [auth, setAuth] = useState<{ step: "idle" | "email" | "code"; email: string; code: string; dev?: string }>({ step: "idle", email: "", code: "" });
  const [sign, setSign] = useState<any[] | null>(null);
  const [signedName, setSignedName] = useState("");
  const [done, setDone] = useState<any | null>(null);
  const [pay, setPay] = useState<{ secret: string; amount: number } | null>(null);
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api("GET", `/public/businesses/${slug}/event-items`).then((r) => setItems(r.items)).catch((e) => setError(errMsg(e))); }, [slug]);
  useEffect(() => { setDay(null); if (date) api("GET", `/public/businesses/${slug}/event-days?from=${date}&days=1`).then((r) => setDay(r.days[0])).catch(() => null); }, [slug, date]);
  const chosen = Object.entries(cart).filter(([, n]) => n > 0).map(([serviceId, quantity]) => ({ serviceId, quantity }));
  const total = chosen.reduce((a, c) => a + (items.find((i) => i.id === c.serviceId)?.price ?? 0) * c.quantity, 0);
  const deposit = Math.round((total * (b.settings?.depositPct ?? 0)) / 100);
  const hasMain = chosen.some((c) => !items.find((i) => i.id === c.serviceId)?.isAddon);
  const ready = date && day?.open && hasMain && address.trim().length >= 6;
  const why: Record<string, string> = { full: "We're fully booked that day.", blackout: "We're closed that day.", too_soon: "That's too soon for us. Please pick a later date.", past: "That date has passed." };

  const book = async () => {
    if (!session.get()) return setAuth({ ...auth, step: "email" });
    setBusy(true); setError(null);
    try {
      const online = b.acceptsOnlinePayment && !!(await stripeKey());
      const r = await api("POST", `/public/me/businesses/${slug}/events`, { date, items: chosen, address: address.trim(), notes: notes || undefined, phone: phone || undefined, payOnline: online });
      setDone(r.appointment);
      if (r.payment?.clientSecret) setPay({ secret: r.payment.clientSecret, amount: r.payment.amount });
    } catch (e) {
      if (e instanceof ApiError && e.code === "agreement_required") {
        const [all, mine] = await Promise.all([api("GET", `/public/businesses/${slug}/agreements`), api("GET", `/public/me/businesses/${slug}/agreements?careType=event`)]);
        setSign(all.agreements.filter((a: any) => mine.missing.some((m: any) => m.id === a.id)));
      } else setError(errMsg(e));
    } finally { setBusy(false); }
  };
  const signIn = async () => {
    setBusy(true); setError(null);
    try {
      if (auth.step === "email") { const r = await api("POST", "/auth/start", { email: auth.email.trim() }); setAuth({ ...auth, step: "code", dev: r.devCode }); setBusy(false); }
      else { const r = await api("POST", "/auth/verify", { email: auth.email.trim(), code: auth.code }); session.set(r.token); setAuth({ ...auth, step: "idle" }); setBusy(false); await book(); }
    } catch (e) { setError(errMsg(e)); setBusy(false); }
  };
  const signAndBook = async () => {
    try { for (const a of sign!) await api("POST", `/public/me/businesses/${slug}/agreements/${a.id}/sign`, { signedName: signedName.trim() }); setSign(null); await book(); } catch (e) { setError(errMsg(e)); }
  };

  if (done) return (
    <main className="mx-auto max-w-lg space-y-5 p-6 py-14">
      <span className="grid size-14 place-items-center rounded-full bg-ink text-white"><PartyPopper size={26} /></span>
      <h1 className="font-display text-3xl font-bold">{done.status === "requested" ? "Request sent." : "You're booked!"}</h1>
      <p className="text-muted">{b.name} · ref {done.ref} · {longDate(done.checkIn)} · {money(done.subtotal)}</p>
      {pay && !paid && <Card className="space-y-3 p-5"><p className="font-semibold">Pay your {money(pay.amount)} deposit</p><StripePay clientSecret={pay.secret} mode="payment" label={`Pay ${money(pay.amount)}`} onDone={async () => { await api("POST", `/public/me/bookings/${done.id}/payment-confirmed`, {}).catch(() => null); setPaid(true); }} /></Card>}
      {paid && <p className="flex items-center gap-2 font-semibold text-success"><Check size={18} /> Deposit paid.</p>}
    </main>
  );

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-5 pb-24 sm:p-8">
      <header><h1 className="font-display text-2xl font-bold">{b.name}</h1><p className="text-sm text-muted">Book a set piece, or <a className="underline" href={`/s/${slug}/quote`}>request a quote</a> for something custom.{b.careTypes.includes("rental") && <> Renting a backdrop? <a className="underline" href={`/b/${slug}?rentals=1`}>See rentals</a>.</>}</p></header>
      <Card className="space-y-2 p-5">
        <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {day && !day.open && <p className="text-sm text-danger">{why[day.reason ?? ""] ?? "That day isn't available."}</p>}
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((i) => {
          const n = cart[i.id] ?? 0;
          return (
            <Card key={i.id} className={clsx("overflow-hidden", n > 0 && "ring-2 ring-ink")}>
              {i.photoUrl ? <img src={i.photoUrl} alt="" className="aspect-[16/9] w-full object-cover" /> : <div className="grid aspect-[16/9] w-full place-items-center bg-tint text-muted"><PartyPopper size={30} /></div>}
              <div className="space-y-2 p-4">
                <div className="flex justify-between gap-3"><p className="font-semibold">{i.name}{i.isAddon && <span className="ml-1 text-xs font-normal text-muted">add-on</span>}</p><p className="font-semibold">{money(i.price)}</p></div>
                <p className="text-sm text-muted">{i.description}</p>
                <div className="flex justify-end">{n === 0 ? <Button size="sm" variant="secondary" onClick={() => setCart({ ...cart, [i.id]: 1 })}>Add</Button> : (
                  <span className="flex items-center gap-2">
                    <button aria-label={`Fewer ${i.name}`} onClick={() => setCart({ ...cart, [i.id]: n - 1 })} className="grid size-8 place-items-center rounded-full border border-line"><Minus size={14} /></button>
                    <span className="w-6 text-center font-semibold">{n}</span>
                    <button aria-label={`More ${i.name}`} onClick={() => setCart({ ...cart, [i.id]: n + 1 })} className="grid size-8 place-items-center rounded-full border border-line"><Plus size={14} /></button>
                  </span>)}</div>
              </div>
            </Card>
          );
        })}
      </div>
      {chosen.length > 0 && (
        <Card className="space-y-4 p-5">
          <Field label="Delivery address"><Input autoComplete="street-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="123 Oak St, City, ZIP" /></Field>
          <Field label="Mobile number"><Input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="Colors and notes (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Pink and gold, 'Happy 30th Jess!'" /></Field>
          <div className="flex justify-between border-t border-line pt-3 font-semibold"><span>Total</span><span>{money(total)}</span></div>
          {deposit > 0 && <p className="text-sm text-muted">{money(deposit)} deposit holds your date.</p>}
          {!hasMain && <p className="text-sm text-muted">Add-ons go with another item.</p>}
          <ErrorText error={error} />
          {sign?.length ? (
            <div className="space-y-2 rounded-xl bg-canvas p-3">
              <p className="font-semibold">Please review and sign</p>
              {sign.map((a) => <details key={a.id} className="rounded-lg bg-white p-2"><summary className="cursor-pointer font-medium">{a.title}</summary><p className="mt-2 whitespace-pre-wrap text-sm text-muted">{a.body}</p></details>)}
              <Input aria-label="Type your full name to sign" value={signedName} onChange={(e) => setSignedName(e.target.value)} placeholder="Type your full name to sign" />
              <Button className="w-full" disabled={signedName.trim().length < 2} onClick={signAndBook}>Sign and book</Button>
            </div>
          ) : auth.step !== "idle" ? (
            <div className="space-y-2">
              {auth.step === "email" ? <Field label="Your email"><Input type="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} /></Field>
                : <Field label={`Code we emailed to ${auth.email}${auth.dev ? ` (dev: ${auth.dev})` : ""}`}><Input inputMode="numeric" value={auth.code} onChange={(e) => setAuth({ ...auth, code: e.target.value.replace(/\D/g, "") })} /></Field>}
              <Button className="w-full" disabled={busy} onClick={signIn}>{auth.step === "email" ? "Send code" : "Sign in and book"}</Button>
            </div>
          ) : <Button className="w-full" disabled={!ready || busy} onClick={book}>{busy ? "Booking…" : deposit ? `Book and pay ${money(deposit)} deposit` : "Book"}</Button>}
        </Card>
      )}
    </main>
  );
}
