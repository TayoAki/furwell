"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { StripePay } from "@/components/stripe-pay";
import { useStripeKey } from "@/lib/public-config";
import { Badge, Button, Card } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { money } from "@/lib/format";

export default function InvoicePage() {
  const { token } = useParams<{ token: string }>();
  const [d, setD] = useState<any | null>(null);
  const stripeReady = !!useStripeKey();
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api("GET", `/public/invoices/${token}`).then(setD).catch((e) => setError(errMsg(e)));
  useEffect(() => { load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <main className="p-10 text-center text-muted">{error ?? "Loading…"}</main>;
  const i = d.invoice;
  const due = i.total - i.paid;
  const start = async () => { try { const r = await api("POST", `/public/invoices/${token}/pay`, {}); if (r.clientSecret) setSecret(r.clientSecret); else load(); } catch (e) { setError(errMsg(e)); } };
  return (
    <main className="mx-auto max-w-lg space-y-4 p-4 py-10">
      <p className="text-sm text-muted">{d.business.name}{d.business.address ? ` · ${d.business.address}` : ""}</p>
      <h1 className="flex items-center gap-3 font-display text-2xl font-bold">Invoice #{i.number} <Badge tone={i.status === "paid" ? "success" : i.status === "void" ? "danger" : "warning"}>{i.status}</Badge></h1>
      {d.client && <p className="text-sm">For {d.client.firstName} {d.client.lastName}{i.dueDate ? ` · due ${i.dueDate}` : ""}</p>}
      <Card className="divide-y divide-line text-sm">
        {i.lines.map((l: any, k: number) => <div key={k} className="flex justify-between px-4 py-2.5"><span>{l.name}{l.qty > 1 ? ` × ${l.qty}` : ""}</span><span>{money(l.amount)}</span></div>)}
        {i.discount > 0 && <div className="flex justify-between px-4 py-2.5"><span>Discount</span><span>−{money(i.discount)}</span></div>}
        {i.tax > 0 && <div className="flex justify-between px-4 py-2.5"><span>Tax</span><span>{money(i.tax)}</span></div>}
        {i.tip > 0 && <div className="flex justify-between px-4 py-2.5"><span>Tip</span><span>{money(i.tip)}</span></div>}
        {i.paid > 0 && <div className="flex justify-between px-4 py-2.5"><span>Paid</span><span>−{money(i.paid)}</span></div>}
        <div className="flex justify-between px-4 py-3 text-base font-semibold"><span>{due > 0 ? "Amount due" : "Total"}</span><span>{money(due > 0 ? due : i.total)}</span></div>
      </Card>
      {i.note && <p className="text-sm text-muted">{i.note}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      {i.status === "open" && due > 0 && (
        !d.paymentsLive || !stripeReady ? <p className="rounded-lg bg-tint p-3 text-sm">Online card payment isn't switched on yet. Please pay {d.business.name} directly{d.business.phone ? ` (${d.business.phone})` : ""}.</p>
        : secret ? <StripePay clientSecret={secret} mode="payment" label={`Pay ${money(due)}`} onDone={async () => { await api("POST", `/public/invoices/${token}/confirm`, {}); setSecret(null); load(); }} />
        : <Button className="w-full" onClick={start}>Pay {money(due)} by card</Button>
      )}
      {i.status === "paid" && <p className="text-center font-semibold text-success">Paid. Thank you!</p>}
    </main>
  );
}
