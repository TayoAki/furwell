"use client";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { ClientPicker } from "@/components/phone-booking";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { longDate, money, todayIn } from "@/lib/format";

/** Weekly or every-other-week pickups (a bread share): each pickup becomes an order a week ahead. */
export default function Pickups() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/bakery/plans`);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = async (id: string, status: string) => { try { await api("PATCH", `${b}/bakery/plans/${id}`, { status }); list.reload(); } catch (e) { setError(errMsg(e)); } };
  return (
    <>
      <PageHeader title="Weekly pickups" sub="Customers sign up from your menu (items marked “weekly” on Menu). Each pickup shows up in Orders a week ahead, and the balance is collected before pickup." actions={<Button size="sm" onClick={() => setAdding(true)}>Add a customer</Button>} />
      <ErrorText error={list.error ?? error} />
      {list.data && !list.data.plans.length && <Empty>No weekly pickups yet.</Empty>}
      <Card className="divide-y divide-line text-sm">{(list.data?.plans ?? []).map((p: any) => (
        <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span><b>{p.client.firstName} {p.client.lastName}</b> · {p.quantity} × {p.item} <Badge tone={p.status === "active" ? "success" : p.status === "paused" ? "warning" : "neutral"}>{p.status}</Badge>
            <span className="block text-muted">{p.frequency === "weekly" ? "Every week" : "Every other week"} · {p.window} · from {longDate(p.startDate)} · {money(p.pricePerPickup)} each</span></span>
          <span className="flex gap-2">
            {p.status === "active" && <Button size="sm" variant="secondary" onClick={() => set(p.id, "paused")}>Pause</Button>}
            {p.status === "paused" && <Button size="sm" variant="secondary" onClick={() => set(p.id, "active")}>Resume</Button>}
            {p.status !== "cancelled" && <Button size="sm" variant="secondary" onClick={() => set(p.id, "cancelled")}>Cancel</Button>}
          </span>
        </div>
      ))}</Card>
      {adding && <AddPlan b={b} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); list.reload(); }} />}
    </>
  );
}

function AddPlan({ b, onClose, onSaved }: { b: string; onClose: () => void; onSaved: () => void }) {
  const { business } = useBusiness();
  const services = useApi(`${b}/services`);
  const wins = useApi(`${b}/bakery/windows`);
  const menu = (services.data?.services ?? []).filter((s: any) => s.careType === "event" && s.active && !s.customQuote && !s.isAddon);
  const [client, setClient] = useState<any | null>(null);
  const [f, setF] = useState({ serviceId: "", quantity: 1, windowId: "", frequency: "weekly", startDate: todayIn(business.timezone) });
  const [error, setError] = useState<string | null>(null);
  const s = menu.find((m: any) => m.id === f.serviceId);
  const chosen = Object.fromEntries((s?.options ?? []).filter((g: any) => g.required && !g.multi).map((g: any) => [g.key, g.choices[0].key]));
  return (
    <Modal open onClose={onClose} title="Add a weekly pickup">
      <div className="space-y-4 text-sm">
        <ClientPicker value={client} onChange={setClient} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Item"><Select value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })}><option value="">Choose…</option>{menu.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>
          <Field label="How many"><Input type="number" min={1} value={f.quantity} onChange={(e) => setF({ ...f, quantity: Math.max(1, Number(e.target.value)) })} /></Field>
          <Field label="Pickup time"><Select value={f.windowId} onChange={(e) => setF({ ...f, windowId: e.target.value })}><option value="">Choose…</option>{(wins.data?.windows ?? []).filter((w: any) => w.active).map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
          <Field label="How often"><Select value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}><option value="weekly">Every week</option><option value="biweekly">Every other week</option></Select></Field>
          <Field label="Starting"><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
        </div>
        {s?.options?.length > 0 && <p className="text-muted">Uses the first choice for each option ({Object.values(chosen).join(", ")}). Change an order&apos;s details from Orders.</p>}
        <ErrorText error={error} />
        <Button className="w-full" disabled={!client || !f.serviceId || !f.windowId} onClick={async () => { try { await api("POST", `${b}/bakery/plans`, { ...f, clientId: client.id, chosen }); onSaved(); } catch (e) { setError(errMsg(e)); } }}>Add</Button>
      </div>
    </Modal>
  );
}
