"use client";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { StripePay } from "@/components/stripe-pay";
import { stripeKey } from "@/lib/public-config";
import { Badge, Button, Card, ErrorText, Modal, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { money } from "@/lib/format";

/** Card on file, packages, memberships and invoices for one client. */
export function ClientBilling({ clientId }: { clientId: string }) {
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const d = useApi(`${b}/clients/${clientId}/billing`);
  const pkgs = useApi(`${b}/packages`);
  const plans = useApi(`${b}/membership-plans`);
  const [secret, setSecret] = useState<string | null>(null);
  const [sell, setSell] = useState<{ kind: "package" | "membership"; id: string; method: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!d.data) return null;
  const x = d.data;
  const saveCard = async () => {
    setError(null);
    try { const r = await api("POST", `${b}/clients/${clientId}/card/setup`, {}); if ((await stripeKey()) && !r.id.startsWith("seti_fake")) setSecret(r.clientSecret); else d.reload(); } catch (e) { setError(errMsg(e)); }
  };
  const doSell = async () => {
    if (!sell) return;
    setError(null);
    try {
      if (sell.kind === "package") await api("POST", `${b}/clients/${clientId}/packages`, { packageId: sell.id, method: sell.method });
      else await api("POST", `${b}/clients/${clientId}/memberships`, { planId: sell.id, method: sell.method });
      setSell(null); d.reload();
    } catch (e) { setError(errMsg(e)); }
  };
  return (
    <section className="mt-8">
      <h2 className="mb-3 font-semibold">Billing</h2>
      <ErrorText error={error} />
      <Card className="divide-y divide-line text-sm">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="flex flex-wrap items-center gap-2">Card on file: {x.cards.length ? x.cards.map((c: any) => (
            <span key={c.id} className="inline-flex items-center gap-1">{c.brand} •••• {c.last4}{can("front") && <button className="text-xs text-muted underline" onClick={async () => { if (!confirm("Remove this card?")) return; await api("DELETE", `${b}/clients/${clientId}/cards/${c.id}`); d.reload(); }}>remove</button>}</span>
          )) : <span className="text-muted">none</span>}</span>
          {can("front") && <Button size="sm" variant="secondary" onClick={saveCard}>{x.cards.length ? "Replace card" : "Save a card"}</Button>}
        </div>
        {x.memberships.filter((m: any) => m.status !== "cancelled").map((m: any) => (
          <div key={m.id} className="flex items-center justify-between px-4 py-3"><span>Membership: <span className="font-semibold">{m.name}</span> · {money(m.monthlyPrice)}/mo · renews {m.periodEnd} <Badge tone={m.status === "active" ? "success" : "danger"}>{m.status}</Badge></span>
            {can("front") && <Button size="sm" variant="ghost" onClick={async () => { await api("POST", `${b}/memberships/${m.id}/cancel`, {}); d.reload(); }}>Cancel</Button>}</div>
        ))}
        {x.packages.map((p: any) => <div key={p.id} className="px-4 py-3">Package: <span className="font-semibold">{p.name}</span> · {Object.values(p.credits as Record<string, number>).reduce((a, c) => a + c, 0)} visits left · expires {p.expiresOn}</div>)}
        {can("front") && (
          <div className="flex flex-wrap gap-2 px-4 py-3">
            <Button size="sm" variant="secondary" disabled={!(pkgs.data?.packages ?? []).length} onClick={() => setSell({ kind: "package", id: pkgs.data.packages[0].id, method: "cash" })}>Sell a package</Button>
            <Button size="sm" variant="secondary" disabled={!(plans.data?.plans ?? []).length} onClick={() => setSell({ kind: "membership", id: plans.data.plans[0].id, method: x.cards.length ? "card_on_file" : "cash" })}>Start membership</Button>
          </div>
        )}
        {x.invoices.slice(0, 8).map((i: any) => (
          <div key={i.id} className="flex justify-between px-4 py-2.5"><span>Invoice #{i.number} · {new Date(i.createdAt).toLocaleDateString()}</span><span className="flex items-center gap-2">{money(i.total)}<Badge tone={i.status === "paid" ? "success" : i.status === "void" ? "danger" : "warning"}>{i.status}</Badge></span></div>
        ))}
      </Card>
      <Modal open={!!secret} onClose={() => setSecret(null)} title="Save a card">
        {secret && <StripePay clientSecret={secret} mode="setup" label="Save card" onDone={() => { setSecret(null); d.reload(); }} />}
      </Modal>
      <Modal open={!!sell} onClose={() => setSell(null)} title={sell?.kind === "package" ? "Sell a package" : "Start a membership"}>
        {sell && <div className="space-y-3 text-sm">
          <Select value={sell.id} onChange={(e) => setSell({ ...sell, id: e.target.value })}>
            {(sell.kind === "package" ? pkgs.data?.packages ?? [] : plans.data?.plans ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name} · {money(p.price ?? p.monthlyPrice)}{sell.kind === "membership" ? "/mo" : ""}</option>)}
          </Select>
          <Select value={sell.method} onChange={(e) => setSell({ ...sell, method: e.target.value })}>
            {x.cards.length > 0 && <option value="card_on_file">Card on file</option>}<option value="cash">Cash</option><option value="check">Check</option>
          </Select>
          {sell.kind === "membership" && <p className="text-muted">Renews monthly on the card on file.</p>}
          <ErrorText error={error} />
          <Button className="w-full" onClick={doSell}>Charge & add</Button>
        </div>}
      </Modal>
    </section>
  );
}
