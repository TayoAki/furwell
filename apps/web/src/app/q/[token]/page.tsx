"use client";
import clsx from "clsx";
import { Check, PartyPopper } from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { StripePay } from "@/components/stripe-pay";
import { api, errMsg } from "@/lib/api";
import { longDate, money } from "@/lib/format";
import { stripeKey } from "@/lib/public-config";

const hm = (m: number | null) => (m == null ? null : new Date(Date.UTC(2000, 0, 1, Math.floor(m / 60), m % 60)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }));

/** The customer's quote: pick an option, sign, pay the deposit to hold the date; later, pay the balance. */
export default function QuotePage() {
  const { token } = useParams<{ token: string }>();
  const [d, setD] = useState<any | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [signed, setSigned] = useState("");
  const [pay, setPay] = useState<{ secret: string; amount: number } | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api("GET", `/public/quotes/${token}`).then((r) => { setD(r); setPick((p) => p ?? (r.quote.options.length === 1 ? r.quote.options[0].id : null)); }).catch((e) => setError(errMsg(e))), [token]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <main className="grid min-h-dvh place-items-center p-6 text-muted">{error ?? "Loading…"}</main>;
  const { business: b, quote: q, booking } = d;
  const brand = { "--brand": b.brandColor ?? "#db2777" } as React.CSSProperties;
  const open = q.status === "sent" || q.status === "viewed";
  const chosen = q.options.find((o: any) => o.id === pick);
  const needsSign = d.agreements.length > 0;

  const accept = async () => {
    setBusy(true); setError(null);
    try {
      const online = b.acceptsOnlinePayment && !!(await stripeKey());
      const r = await api("POST", `/public/quotes/${token}/accept`, { optionId: pick, signedName: needsSign ? signed.trim() : undefined, payOnline: online });
      if (r.payment?.clientSecret) setPay({ secret: r.payment.clientSecret, amount: r.payment.amount });
      await load();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  const payNow = async () => {
    setBusy(true); setError(null);
    try { const r = await api("POST", `/public/quotes/${token}/pay`, {}); setPay({ secret: r.payment.clientSecret, amount: r.payment.amount }); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  const decline = async () => {
    setBusy(true);
    try { await api("POST", `/public/quotes/${token}/decline`, { reason: reason || undefined }); await load(); setDeclining(false); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <main style={brand} className="min-h-dvh bg-canvas pb-20">
      <header className="bg-white"><div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5"><a href={`/s/${b.slug}`} className="font-display text-lg font-extrabold tracking-tight">{b.name}</a><span className="text-sm text-muted">Quote #{q.number}</span></div></header>
      <div className="mx-auto max-w-3xl space-y-6 px-5 py-10">
        <div>
          <h1 className="font-display text-4xl font-extrabold tracking-[-0.03em]">{q.client?.firstName ? `${q.client.firstName}, here's your quote` : "Your quote"}</h1>
          <p className="mt-2 text-lg text-muted">{[q.title, q.eventDate && longDate(q.eventDate), q.venue].filter(Boolean).join(" · ")}</p>
          {q.installFromMin != null && <p className="text-muted">Setup from {hm(q.installFromMin)}{q.readyByMin != null ? `, ready by ${hm(q.readyByMin)}` : ""}{q.takedown ? `. Takedown ${q.takedownDate && q.takedownDate !== q.eventDate ? `on ${longDate(q.takedownDate)} ` : ""}${q.takedownFromMin != null ? `from ${hm(q.takedownFromMin)}` : ""}` : ""}.</p>}
        </div>

        {booking ? (
          <section className="space-y-4 rounded-3xl bg-white p-6">
            <p className="flex items-center gap-2 text-lg font-semibold"><PartyPopper className="text-[var(--brand)]" /> You&apos;re booked for {longDate(booking.date)}.</p>
            <p className="text-muted">Ref {booking.ref} · Total {money(booking.total)} · Paid {money(booking.paid)}{booking.total > booking.paid ? ` · ${money(booking.total - booking.paid)} left` : ""}</p>
            {pay ? <StripePay clientSecret={pay.secret} mode="payment" label={`Pay ${money(pay.amount)}`} onDone={async () => { await api("POST", `/public/quotes/${token}/payment-confirmed`, {}).catch(() => null); setPay(null); load(); }} />
              : booking.total > booking.paid && b.acceptsOnlinePayment && <button onClick={payNow} disabled={busy} className="inline-flex h-12 items-center rounded-full bg-[var(--brand)] px-6 font-semibold text-white">{booking.paid < booking.depositDue ? `Pay ${money(booking.depositDue - booking.paid)} deposit` : `Pay ${money(booking.total - booking.paid)} balance`}</button>}
            {booking.paid >= booking.total && <p className="flex items-center gap-2 font-semibold text-success"><Check size={18} /> Paid in full. See you there!</p>}
          </section>
        ) : !open ? (
          <p className="rounded-3xl bg-white p-6 text-lg">{q.status === "declined" ? "You declined this quote. Reply to our text if you'd like a new one." : `This quote has expired. Contact ${b.name}${b.phone ? ` at ${b.phone}` : ""} for a new one.`}</p>
        ) : null}

        <div className="space-y-4">
          {q.options.map((o: any) => {
            const on = pick === o.id || q.acceptedOptionId === o.id;
            return (
              <button key={o.id} type="button" disabled={!open} onClick={() => setPick(o.id)} className={clsx("w-full rounded-3xl bg-white p-6 text-left transition", on ? "ring-2 ring-[var(--brand)]" : "ring-1 ring-line", !open && q.acceptedOptionId && !on && "opacity-50")}>
                <div className="flex items-start justify-between gap-4">
                  <div><p className="font-display text-xl font-bold">{o.name}</p>{o.description && <p className="mt-1 text-muted">{o.description}</p>}</div>
                  <div className="text-right"><p className="font-display text-2xl font-extrabold">{money(o.total)}</p>{o.deposit > 0 && <p className="text-sm text-muted">{money(o.deposit)} deposit</p>}</div>
                </div>
                <ul className="mt-4 space-y-2 border-t border-line pt-4">
                  {o.lines.map((l: any, i: number) => (
                    <li key={i} className="flex items-center gap-3">
                      {l.photoUrl && <img src={l.photoUrl} alt="" className="size-12 rounded-lg object-cover" />}
                      <span className="flex-1">{l.quantity > 1 ? `${l.quantity} × ` : ""}{l.name}</span><span className="text-muted">{money(Math.round(l.unitPrice * l.quantity))}</span>
                    </li>
                  ))}
                  {o.discount > 0 && <li className="flex justify-between text-success"><span>Discount</span><span>−{money(o.discount)}</span></li>}
                  {o.tax > 0 && <li className="flex justify-between text-muted"><span>Tax</span><span>{money(o.tax)}</span></li>}
                </ul>
                {on && open && <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)]"><Check size={16} /> Selected</span>}
              </button>
            );
          })}
        </div>

        {open && (
          <section className="space-y-4 rounded-3xl bg-white p-6">
            {needsSign && (
              <div className="space-y-3">
                <p className="font-semibold">Please review and sign</p>
                {d.agreements.map((a: any) => <details key={a.id} className="rounded-xl bg-canvas p-3"><summary className="cursor-pointer font-medium">{a.title}</summary><p className="mt-2 whitespace-pre-wrap text-sm text-muted">{a.body}</p></details>)}
                <input aria-label="Type your full name to sign" className="h-12 w-full rounded-xl border border-line px-4" value={signed} onChange={(e) => setSigned(e.target.value)} placeholder="Type your full name to sign" />
              </div>
            )}
            <p className="text-sm text-muted">{chosen?.deposit ? `A ${money(chosen.deposit)} deposit holds your date${b.nonRefundableDeposit ? " and is non-refundable" : ""}. The rest is due a couple of days before your event.` : "Pick an option to book it."}{q.validUntil ? ` This quote is good until ${longDate(q.validUntil)}.` : ""}</p>
            {error && <p role="alert" className="rounded-xl bg-danger/10 p-3 text-sm text-danger">{error}</p>}
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={accept} disabled={!chosen || busy || (needsSign && signed.trim().length < 2)} className="inline-flex h-12 items-center rounded-full bg-[var(--brand)] px-6 font-semibold text-white disabled:opacity-50">{busy ? "Booking…" : chosen ? `Book ${chosen.name}${chosen.deposit ? ` · pay ${money(chosen.deposit)}` : ""}` : "Pick an option"}</button>
              {!declining ? <button className="text-sm underline" onClick={() => setDeclining(true)}>No thanks</button> : (
                <span className="flex flex-1 items-center gap-2"><input className="h-10 flex-1 rounded-full border border-line px-4 text-sm" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Anything we could change? (optional)" /><button className="text-sm underline" onClick={decline}>Decline</button></span>
              )}
            </div>
          </section>
        )}
        {booking == null && !open && error && <p className="text-danger">{error}</p>}
      </div>
    </main>
  );
}
