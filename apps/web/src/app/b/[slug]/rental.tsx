"use client";
import { industryOf, type Question } from "@furwell/core";
import clsx from "clsx";
import { Check, Minus, PartyPopper, Plus, Tent } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { StripePay } from "@/components/stripe-pay";
import { Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { api, ApiError, errMsg, session } from "@/lib/api";
import { money } from "@/lib/format";
import { stripeKey } from "@/lib/public-config";

type Item = { id: string; name: string; category: string; description: string; price: number; stock: number; photoUrl: string | null; isAddon: boolean; available: number | null };
type Quote = { days: number; rental: number; delivery: number; waiver: number; total: number; deposit: number; depositPct: number; miles: number | null };

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

/** Party rentals: pick a date, see what's free, add an address for delivery, book and pay the deposit. */
export function RentalBooking({ page, initialDate }: { page: any; initialDate?: string | null }) {
  const b = page.business;
  const slug: string = b.slug;
  const ind = industryOf(b.industry);
  const intake: Question[] = ind.rental?.intake ?? industryOf("rentals").rental!.intake;
  const tomorrow = addDays(new Date().toISOString().slice(0, 10), 1);
  const [from, setFrom] = useState(initialDate ?? "");
  const [multi, setMulti] = useState(false);
  const [to, setTo] = useState("");
  const end = multi && to >= from ? to : from;
  const [items, setItems] = useState<Item[]>([]);
  const [terms, setTerms] = useState<any>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [waiver, setWaiver] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [auth, setAuth] = useState<{ step: "idle" | "email" | "code"; email: string; code: string; dev?: string }>({ step: "idle", email: "", code: "" });
  const [sign, setSign] = useState<any[] | null>(null);
  const [signedName, setSignedName] = useState("");
  const [done, setDone] = useState<any | null>(null);
  const [pay, setPay] = useState<{ secret: string; amount: number } | null>(null);
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // What's free on the chosen days (or the whole catalog before a date is picked).
  useEffect(() => {
    const q = from ? `?from=${from}&to=${end}` : "";
    api("GET", `/public/businesses/${slug}/rentals${q}`).then((r) => {
      setItems(r.items); setTerms(r.terms);
      // Drop anything that's no longer free in the new dates.
      setCart((c) => Object.fromEntries(Object.entries(c).map(([id, n]) => [id, Math.min(n, r.items.find((i: Item) => i.id === id)?.available ?? n)]).filter(([, n]) => (n as number) > 0)));
    }).catch((e) => setError(errMsg(e)));
  }, [slug, from, end]);

  const chosen = Object.entries(cart).filter(([, n]) => n > 0).map(([serviceId, quantity]) => ({ serviceId, quantity }));
  const key = JSON.stringify([from, end, chosen, address.trim(), waiver]);
  useEffect(() => {
    setQuote(null); setQuoteErr(null);
    if (!from || !chosen.length || address.trim().length < 6) return;
    const t = setTimeout(() => api("POST", `/public/businesses/${slug}/rentals/quote`, { from, to: end, items: chosen, address: address.trim(), waiver }).then((r) => setQuote(r.quote)).catch((e) => setQuoteErr(errMsg(e))), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, slug]);

  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const i of items) m.set(i.category, [...(m.get(i.category) ?? []), i]);
    return [...m];
  }, [items]);
  const itemsTotal = chosen.reduce((a, c) => a + (items.find((i) => i.id === c.serviceId)?.price ?? 0) * c.quantity, 0) * (from ? Math.max(1, Math.round((Date.parse(end) - Date.parse(from)) / 86_400_000) + 1) : 1);
  const ready = !!(from && chosen.length && quote && !quoteErr);

  const book = async () => {
    if (!session.get()) return setAuth({ ...auth, step: "email" });
    setBusy(true); setError(null);
    try {
      const online = b.acceptsOnlinePayment && !!(await stripeKey());
      const r = await api("POST", `/public/me/businesses/${slug}/rentals`, { from, to: end, items: chosen, address: address.trim(), waiver, details: answers, notes: typeof answers.notes === "string" ? answers.notes : undefined, phone: phone || undefined, payOnline: online && (quote?.deposit ?? 0) > 0 });
      setDone(r.appointment);
      if (r.payment?.clientSecret) setPay({ secret: r.payment.clientSecret, amount: r.payment.amount });
    } catch (e) {
      if (e instanceof ApiError && e.code === "agreement_required") {
        const [all, mine] = await Promise.all([api("GET", `/public/businesses/${slug}/agreements`), api("GET", `/public/me/businesses/${slug}/agreements?careType=rental`)]);
        setSign(all.agreements.filter((a: any) => mine.missing.some((m: any) => m.id === a.id)));
      } else setError(errMsg(e));
    } finally { setBusy(false); }
  };
  const signIn = async () => {
    setBusy(true); setError(null);
    try {
      if (auth.step === "email") { const r = await api("POST", "/auth/start", { email: auth.email.trim() }); setAuth({ ...auth, step: "code", dev: r.devCode }); }
      else { const r = await api("POST", "/auth/verify", { email: auth.email.trim(), code: auth.code }); session.set(r.token); setAuth({ ...auth, step: "idle" }); setBusy(false); await book(); }
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  const signAndBook = async () => {
    setBusy(true); setError(null);
    try { for (const a of sign!) await api("POST", `/public/me/businesses/${slug}/agreements/${a.id}/sign`, { signedName: signedName.trim() }); setSign(null); } catch (e) { setError(errMsg(e)); setBusy(false); return; }
    setBusy(false); await book();
  };

  if (done) return (
    <main className="mx-auto max-w-lg space-y-5 p-6 py-14">
      <span className="grid size-14 place-items-center rounded-full bg-ink text-white"><PartyPopper size={26} /></span>
      <h1 className="font-display text-3xl font-bold">{done.status === "requested" ? "Request sent." : "Your party is booked."}</h1>
      <p className="text-muted">{b.name} · ref {done.ref}. Delivery on {nice(done.checkIn)}{done.checkOut !== done.checkIn ? `, pickup on ${nice(done.checkOut)}` : ""}.</p>
      <p className="rounded-2xl bg-white p-4">Total {money(done.subtotal)}{done.depositDue ? ` · ${money(done.depositDue)} deposit holds your date` : ""}</p>
      {pay && !paid && <Card className="space-y-3 p-5"><p className="font-semibold">Pay your {money(pay.amount)} deposit</p><StripePay clientSecret={pay.secret} mode="payment" label={`Pay ${money(pay.amount)}`} onDone={async () => { await api("POST", `/public/me/bookings/${done.id}/payment-confirmed`, {}).catch(() => null); setPaid(true); }} /></Card>}
      {paid && <p className="flex items-center gap-2 font-semibold text-success"><Check size={18} /> Deposit paid. Your date is held.</p>}
      <p className="text-sm text-muted">We&apos;ll text you the day before and when we&apos;re on the way.</p>
    </main>
  );

  return (
    <main className="mx-auto max-w-5xl p-5 pb-32 sm:p-8">
      <header className="flex items-center gap-4">
        <div className="grid size-14 place-items-center rounded-2xl bg-ink text-white"><Tent /></div>
        <div><h1 className="font-display text-2xl font-bold">{b.name}</h1><p className="text-sm text-muted">Party rentals{b.city ? ` · ${b.city}` : ""}</p></div>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_340px]">
        <div className="space-y-8">
          <Card className="space-y-4 p-5">
            <h2 className="font-semibold">When&apos;s the party?</h2>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Party date"><Input type="date" min={tomorrow} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              {multi && <Field label="Keep it until"><Input type="date" min={from || tomorrow} value={to} onChange={(e) => setTo(e.target.value)} /></Field>}
              <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={multi} onChange={(e) => { setMulti(e.target.checked); if (e.target.checked && !to) setTo(addDays(from || tomorrow, 1)); }} className="size-4" /> More than one day</label>
            </div>
            {!from && <p className="text-sm text-muted">Pick a date to see what&apos;s free.</p>}
          </Card>

          {groups.map(([cat, list]) => (
            <section key={cat}>
              <h2 className="mb-3 font-display text-xl font-bold">{cat}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {list.map((i) => {
                  const n = cart[i.id] ?? 0;
                  const out = i.available === 0;
                  const max = i.available ?? i.stock;
                  return (
                    <Card key={i.id} className={clsx("overflow-hidden", n > 0 && "ring-2 ring-ink", out && "opacity-60")}>
                      {i.photoUrl ? <img src={i.photoUrl} alt="" className="aspect-[16/9] w-full object-cover" /> : <div className="grid aspect-[16/9] w-full place-items-center bg-tint text-muted"><Tent size={32} /></div>}
                      <div className="space-y-2 p-4">
                        <div className="flex items-start justify-between gap-3"><p className="font-semibold">{i.name}</p><p className="whitespace-nowrap font-semibold">{money(i.price)}<span className="text-xs font-normal text-muted">/day</span></p></div>
                        <p className="text-sm text-muted">{i.description}</p>
                        <div className="flex items-center justify-between pt-1">
                          <span className={clsx("text-xs font-medium", out ? "text-danger" : "text-muted")}>{i.available == null ? "" : out ? "Booked that day" : max > 1 ? `${max} free` : "1 free"}</span>
                          {!out && (n === 0
                            ? <Button size="sm" variant="secondary" disabled={!from} onClick={() => setCart({ ...cart, [i.id]: 1 })}>Add</Button>
                            : <span className="flex items-center gap-2">
                                <button aria-label={`Fewer ${i.name}`} onClick={() => setCart({ ...cart, [i.id]: n - 1 })} className="grid size-8 place-items-center rounded-full border border-line"><Minus size={14} /></button>
                                <span className="w-6 text-center font-semibold">{n}</span>
                                <button aria-label={`More ${i.name}`} disabled={n >= max} onClick={() => setCart({ ...cart, [i.id]: n + 1 })} className="grid size-8 place-items-center rounded-full border border-line disabled:opacity-40"><Plus size={14} /></button>
                              </span>)}
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </section>
          ))}

          {chosen.length > 0 && (
            <Card className="space-y-5 p-5">
              <h2 className="font-semibold">Where are we delivering?</h2>
              <Field label="Party address" hint={terms?.deliveryMaxMiles ? `We deliver up to ${terms.deliveryMaxMiles} miles. The fee shows once you enter the address.` : undefined}><Input autoComplete="street-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="123 Oak St, City, ZIP" /></Field>
              <Field label="Mobile number" hint="For delivery-day texts."><Input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
              {intake.map((q) => q.type === "text" ? (
                <Field key={q.key} label={`${q.label} (optional)`}><textarea className="min-h-20 w-full rounded-lg border border-line bg-white p-3 text-sm" placeholder={q.placeholder} value={(answers[q.key] as string) ?? ""} onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.value })} /></Field>
              ) : (
                <fieldset key={q.key}><legend className="mb-2 text-sm font-medium">{q.label}</legend>
                  <div className="flex flex-wrap gap-2">{q.options!.map((o) => {
                    const cur = answers[q.key];
                    const on = q.type === "multi" ? Array.isArray(cur) && cur.includes(o.value) : cur === o.value;
                    return <button key={o.value} type="button" aria-pressed={on} onClick={() => setAnswers({ ...answers, [q.key]: q.type === "multi" ? (on ? (cur as string[]).filter((x) => x !== o.value) : [...((cur as string[]) ?? []), o.value]) : o.value })}
                      className={clsx("h-9 rounded-full border px-4 text-sm", on ? "border-ink bg-ink text-white" : "border-line bg-white")}>{o.label}</button>;
                  })}</div>
                </fieldset>
              ))}
            </Card>
          )}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Card className="space-y-3 p-5 text-sm">
            <h2 className="font-display text-lg font-bold">Your party</h2>
            {from ? <p className="text-muted">{nice(from)}{end !== from ? ` – ${nice(end)}` : ""}</p> : <p className="text-muted">No date yet</p>}
            {chosen.length === 0 && <p className="text-muted">Add rentals to see your total.</p>}
            {chosen.map((c) => { const i = items.find((x) => x.id === c.serviceId); return i ? <div key={c.serviceId} className="flex justify-between gap-3"><span>{c.quantity > 1 ? `${c.quantity} × ` : ""}{i.name}</span><span>{money(i.price * c.quantity * (quote?.days ?? 1))}</span></div> : null; })}
            {chosen.length > 0 && <>
              <div className="flex justify-between gap-3 text-muted"><span>Delivery and pickup{quote?.miles != null ? ` (${quote.miles} mi)` : ""}</span><span>{quote ? (quote.delivery ? money(quote.delivery) : "Free") : "Enter address"}</span></div>
              {terms?.damageWaiverPct > 0 && <label className="flex items-center justify-between gap-3"><span className="flex items-center gap-2"><input type="checkbox" checked={waiver} onChange={(e) => setWaiver(e.target.checked)} className="size-4" /> Damage waiver ({terms.damageWaiverPct}%)</span><span>{quote?.waiver ? money(quote.waiver) : ""}</span></label>}
              <div className="flex justify-between border-t border-line pt-3 text-base font-semibold"><span>Total</span><span>{money(quote?.total ?? itemsTotal)}</span></div>
              {quote && quote.deposit > 0 && <p className="text-muted">{money(quote.deposit)} deposit ({quote.depositPct}%) holds your date. The rest is due on delivery.</p>}
            </>}
            <ErrorText error={quoteErr ?? error} />
            {sign && sign.length > 0 ? (
              <div className="space-y-2 rounded-xl bg-canvas p-3">
                <p className="font-semibold">Please review and sign</p>
                {sign.map((a) => <details key={a.id} className="rounded-lg bg-white p-2"><summary className="cursor-pointer font-medium">{a.title}</summary><p className="mt-2 whitespace-pre-wrap text-muted">{a.body}</p></details>)}
                <Input aria-label="Type your full name to sign" value={signedName} onChange={(e) => setSignedName(e.target.value)} placeholder="Type your full name to sign" />
                <Button className="w-full" disabled={busy || signedName.trim().length < 2} onClick={signAndBook}>Sign and book</Button>
              </div>
            ) : auth.step !== "idle" ? (
              <div className="space-y-2">
                {auth.step === "email"
                  ? <Field label="Your email"><Input type="email" autoComplete="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} /></Field>
                  : <Field label={`Code we emailed to ${auth.email}${auth.dev ? ` (dev: ${auth.dev})` : ""}`}><Input inputMode="numeric" autoComplete="one-time-code" value={auth.code} onChange={(e) => setAuth({ ...auth, code: e.target.value.replace(/\D/g, "") })} /></Field>}
                <Button className="w-full" disabled={busy} onClick={signIn}>{auth.step === "email" ? "Send code" : "Sign in and book"}</Button>
              </div>
            ) : (
              <Button className="w-full" disabled={!ready || busy} onClick={book}>{busy ? "Booking…" : quote?.deposit ? `Book and pay ${money(quote.deposit)} deposit` : "Book"}</Button>
            )}
          </Card>
        </aside>
      </div>
    </main>
  );
}
