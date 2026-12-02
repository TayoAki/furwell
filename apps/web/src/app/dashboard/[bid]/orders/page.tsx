"use client";
import { addDaysIso, UNITS } from "@furwell/core";
import clsx from "clsx";
import { Check, ChevronLeft, ChevronRight, Plus, Printer, Truck } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { PhoneOrder } from "@/components/bakery-phone-order";
import { Badge, Button, Card, Empty, ErrorText, Input, PageHeader, Select, statusTone } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { longDate, money, STATUS_LABEL, todayIn } from "@/lib/format";

const PAY = [["cash", "Cash"], ["venmo", "Venmo"], ["zelle", "Zelle"], ["cash_app", "Cash App"], ["paypal", "PayPal"], ["check", "Check"], ["other", "Other"]] as const;

function Orders() {
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const params = useSearchParams();
  const [date, setDate] = useState(() => params.get("date") ?? todayIn(business.timezone));
  const [tab, setTab] = useState<"orders" | "bake" | "shop">("orders");
  const day = useApi(`${b}/bakery/day?date=${date}`);
  const shop = useApi(tab === "shop" ? `${b}/bakery/shopping?from=${date}&to=${addDaysIso(date, 6)}` : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newOrder, setNewOrder] = useState(false);
  const orders: any[] = day.data?.orders ?? [];
  const act = async (key: string, fn: () => Promise<unknown>) => { setBusy(key); setError(null); try { await fn(); day.reload(); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); } };
  const byWindow = useMemo(() => { const m = new Map<string, any[]>(); for (const o of orders) m.set(o.window ?? "No time", [...(m.get(o.window ?? "No time") ?? []), o]); return [...m]; }, [orders]);
  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Orders" sub={`${longDate(date)} · ${orders.length} order${orders.length === 1 ? "" : "s"}`}
          actions={<div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" aria-label="Previous day" onClick={() => setDate(addDaysIso(date, -1))}><ChevronLeft size={16} /></Button>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
            <Button variant="secondary" size="sm" aria-label="Next day" onClick={() => setDate(addDaysIso(date, 1))}><ChevronRight size={16} /></Button>
            {can("front") && <Button size="sm" className="whitespace-nowrap" onClick={() => setNewOrder(true)}><Plus size={16} /> New order</Button>}
          </div>} />
        <div className="mb-5 flex gap-2">
          {([["orders", "Orders"], ["bake", "Bake list"], ["shop", "Shopping list (7 days)"]] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={clsx("h-9 rounded-full px-4 text-sm font-semibold", tab === k ? "bg-ink text-white" : "border border-line bg-white")}>{l}</button>)}
          {tab === "orders" && orders.length > 0 && <Button size="sm" variant="secondary" className="ml-auto" onClick={() => window.print()}><Printer size={14} /> Print tickets</Button>}
        </div>
        <ErrorText error={day.error ?? error} />
      </div>

      {tab === "orders" && (
        <>
          {day.data && !orders.length && <Empty>No orders for this day.</Empty>}
          <div className="space-y-6 print:hidden">
            {byWindow.map(([w, list]) => (
              <section key={w}>
                <h2 className="mb-2 font-semibold">{w}</h2>
                <div className="space-y-3">
                  {list.map((o) => (
                    <Card key={o.id} className="flex flex-col gap-4 p-4 text-sm sm:flex-row sm:items-start">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="flex flex-wrap items-center gap-2 font-semibold">{o.client ? `${o.client.firstName} ${o.client.lastName}`.trim() : "Customer"} · {o.ref}
                          <Badge tone={statusTone(o.status)}>{STATUS_LABEL[o.status] ?? o.status}</Badge>
                          {o.fulfillment === "delivery" && <Badge tone="dark">Delivery</Badge>}{o.pickupPlanId && <Badge>Weekly</Badge>}{o.dropId && <Badge>Drop</Badge>}</p>
                        {o.client?.phone && <p className="text-muted">{o.client.phone}{o.address ? ` · ${o.address}` : ""}</p>}
                        <ul className="space-y-0.5">{o.items.map((i: any, k: number) => <li key={k}><b>{i.quantity} ×</b> {i.name}{i.options.length ? <span className="text-muted"> — {i.options.map((x: string) => x.replace(/^[^:]+: /, "")).join(", ")}</span> : null}</li>)}</ul>
                        {o.notes && <p className="rounded-lg bg-tint p-2">&ldquo;{o.notes}&rdquo;</p>}
                        {o.details && Object.keys(o.details).length > 0 && <p className="text-muted">{Object.entries(o.details).map(([k, v]) => `${k}: ${Array.isArray(v) ? (v as string[]).join(", ") : v}`).join(" · ")}</p>}
                        <p>{money(o.total)}{o.balance > 0 ? <span className="font-semibold text-danger"> · {money(o.balance)} due</span> : <span className="text-success"> · paid</span>}</p>
                      </div>
                      <div className="flex flex-wrap gap-2 sm:w-44 sm:flex-col">
                        {o.status !== "completed" && o.status !== "ready" && o.fulfillment !== "delivery" && <Button size="sm" disabled={!!busy} onClick={() => act(o.id, () => api("POST", `${b}/bakery/orders/${o.id}/step`, { step: "ready" }))}><Check size={14} /> Ready</Button>}
                        {o.status !== "completed" && o.fulfillment === "delivery" && o.status !== "in_progress" && <Button size="sm" disabled={!!busy} onClick={() => act(o.id, () => api("POST", `${b}/bakery/orders/${o.id}/step`, { step: "on_way" }))}><Truck size={14} /> Out for delivery</Button>}
                        {o.status !== "completed" && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => act(o.id, () => api("POST", `${b}/bakery/orders/${o.id}/step`, { step: o.fulfillment === "delivery" ? "delivered" : "picked_up" }))}>{o.fulfillment === "delivery" ? "Delivered" : "Picked up"}</Button>}
                        {o.balance > 0 && can("front") && (
                          <Select aria-label="Mark paid" value="" onChange={(e) => e.target.value && act(o.id, () => api("POST", `${b}/bakery/orders/${o.id}/paid`, { method: e.target.value }))}>
                            <option value="">Mark paid…</option>{PAY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </Select>
                        )}
                      </div>
                    </Card>
                  ))}
                </div>
              </section>
            ))}
          </div>
          {/* Printable tickets: one per order. */}
          <div className="hidden print:block">
            {orders.map((o) => (
              <div key={o.id} className="mb-4 break-inside-avoid border-b border-dashed border-black pb-4 text-[12pt]">
                <p className="text-[16pt] font-bold">{o.client ? `${o.client.firstName} ${o.client.lastName}` : ""} · {o.ref}</p>
                <p>{longDate(date)} · {o.window} · {o.fulfillment === "delivery" ? `Delivery: ${o.address}` : "Pickup"}</p>
                <ul className="mt-2">{o.items.map((i: any, k: number) => <li key={k}>☐ {i.quantity} × {i.name}{i.options.length ? ` — ${i.options.join("; ")}` : ""}</li>)}</ul>
                {o.notes && <p className="mt-2 font-semibold">Note: {o.notes}</p>}
                <p className="mt-2">{o.balance > 0 ? `Collect ${money(o.balance)}` : "Paid"}</p>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === "bake" && day.data && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5 text-sm">
            <h2 className="mb-3 font-semibold">What to bake</h2>
            {!day.data.bake.length ? <p className="text-muted">Nothing to bake this day.</p> : <ul className="divide-y divide-line">{day.data.bake.map((x: any, k: number) => <li key={k} className="flex justify-between gap-4 py-2"><span><b>{x.name}</b>{x.options.length ? <span className="block text-muted">{x.options.join(" · ")}</span> : null}</span><span className="text-lg font-bold">{x.quantity}</span></li>)}</ul>}
          </Card>
          <Card className="p-5 text-sm">
            <h2 className="mb-3 font-semibold">What to measure out</h2>
            {!day.data.needs.length ? <p className="text-muted">Link recipes to menu items (Menu → item → Recipe) to see ingredient totals.</p> : <ul className="divide-y divide-line">{day.data.needs.map((n: any) => <li key={n.ingredientId} className="flex justify-between py-2"><span>{n.name}</span><span className="font-semibold">{n.qty} {UNITS[n.unit]?.label ?? n.unit}{n.grams ? <span className="font-normal text-muted"> ({n.grams.toLocaleString()} g)</span> : null}</span></li>)}</ul>}
          </Card>
        </div>
      )}

      {tab === "shop" && (
        <Card className="p-5 text-sm">
          <h2 className="mb-1 font-semibold">To buy for {longDate(date)} – {longDate(addDaysIso(date, 6))}</h2>
          <p className="mb-3 text-muted">From your recipes, minus what you have on hand (set stock on Recipes & costs).</p>
          {!shop.data?.items?.length ? <p className="text-muted">Nothing to buy, or no recipes linked yet.</p> : (
            <table className="w-full text-left"><thead className="text-muted"><tr><th className="py-1 font-medium">Ingredient</th><th className="font-medium">Need</th><th className="font-medium">On hand</th><th className="font-medium">Buy</th></tr></thead>
              <tbody>{shop.data.items.map((x: any) => <tr key={x.ingredientId} className="border-t border-line"><td className="py-2">{x.name}{x.low && <Badge tone="warning">low</Badge>}</td><td>{x.qty} {UNITS[x.unit]?.label ?? x.unit}</td><td>{x.onHand ?? "—"}</td><td className="font-semibold">{x.toBuy > 0 ? `${x.toBuy} ${UNITS[x.unit]?.label ?? x.unit}${x.packs ? ` (${x.packs} × ${x.packSize})` : ""}` : "—"}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
      )}
      <PhoneOrder open={newOrder} onClose={() => setNewOrder(false)} defaultDate={date} onDone={(d) => { setNewOrder(false); setDate(d); day.reload(); }} />
    </>
  );
}

export default function OrdersPage() {
  return <Suspense><Orders /></Suspense>;
}
