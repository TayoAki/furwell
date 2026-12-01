"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { StripePay } from "@/components/stripe-pay";
import { useStripeKey } from "@/lib/public-config";
import { Button, Card, ErrorText, Field, Input, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { money } from "@/lib/format";

const AMOUNTS = [2500, 5000, 7500, 10000];

/** Buy a gift card online; it's emailed (and printable) once the card payment goes through. */
export default function BuyGiftCard() {
  const { slug } = useParams<{ slug: string }>();
  const [biz, setBiz] = useState<any | null>(null);
  const stripeReady = !!useStripeKey();
  const [f, setF] = useState({ amount: 5000, purchaserEmail: "", recipientName: "", recipientEmail: "", message: "" });
  const [pay, setPay] = useState<{ id: string; secret: string } | null>(null);
  const [done, setDone] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api("GET", `/public/businesses/${slug}`).then((d) => setBiz(d.business)).catch((e) => setError(errMsg(e))); }, [slug]);
  if (done) return (
    <main className="mx-auto max-w-md p-6 py-16 text-center">
      <h1 className="font-display text-3xl font-bold">Gift card sent!</h1>
      <p className="mt-2 text-muted">{f.recipientEmail ? `We emailed it to ${f.recipientEmail}.` : `We emailed it to you.`} Code: <span className="font-mono font-semibold">{done.code}</span></p>
      <a className="mt-6 inline-block underline" href={`/gift/${pay!.id}`}>View & print</a>
    </main>
  );
  return (
    <main className="mx-auto max-w-md space-y-4 p-4 py-10">
      <h1 className="font-display text-2xl font-bold">{biz ? `Give ${biz.name}` : "Gift card"}</h1>
      <Card className="space-y-4 p-4 text-sm">
        <div className="grid grid-cols-4 gap-2">{AMOUNTS.map((a) => <button key={a} onClick={() => setF({ ...f, amount: a })} className={`h-10 rounded-lg ${f.amount === a ? "bg-ink text-white" : "border border-line"}`}>{money(a)}</button>)}</div>
        <Field label="Your email (for the receipt)"><Input type="email" value={f.purchaserEmail} onChange={(e) => setF({ ...f, purchaserEmail: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Their name"><Input value={f.recipientName} onChange={(e) => setF({ ...f, recipientName: e.target.value })} /></Field>
          <Field label="Their email" hint="Blank = send it to you"><Input type="email" value={f.recipientEmail} onChange={(e) => setF({ ...f, recipientEmail: e.target.value })} /></Field>
        </div>
        <Field label="Message"><Textarea value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} placeholder="For Biscuit's spa day!" /></Field>
        <ErrorText error={error} />
        {!pay ? (
          <Button className="w-full" disabled={!f.purchaserEmail.includes("@")} onClick={async () => {
            setError(null);
            try { const r = await api("POST", `/public/businesses/${slug}/gift-cards`, { amount: f.amount, purchaserEmail: f.purchaserEmail, recipientName: f.recipientName || undefined, recipientEmail: f.recipientEmail || undefined, message: f.message || undefined }); setPay({ id: r.giftCardId, secret: r.clientSecret }); } catch (e) { setError(errMsg(e)); }
          }}>Continue to payment · {money(f.amount)}</Button>
        ) : stripeReady ? (
          <StripePay clientSecret={pay.secret} mode="payment" label={`Pay ${money(f.amount)}`} onDone={async () => { const r = await api("POST", `/public/gift-cards/${pay.id}/confirm`, {}); if (r.status === "active") setDone(r); else setError("Payment is still processing. You'll get an email shortly."); }} />
        ) : <p className="rounded-lg bg-tint p-3">Online card payments aren't switched on yet. Ask {biz?.name ?? "the business"} for a gift card in person.</p>}
      </Card>
    </main>
  );
}
