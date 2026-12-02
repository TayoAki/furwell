"use client";
import { addDaysIso } from "@furwell/core";
import { Copy } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { longDate, money, todayIn } from "@/lib/format";

const TONE = { upcoming: "warning", open: "success", closed: "neutral" } as const;
const local = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

/** Bake-day releases: set quantities, orders open and close on a timer, the text list hears first. */
export default function Drops() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/bakery/drops`);
  const [edit, setEdit] = useState<any | null>(null);
  const web = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <>
      <PageHeader title="Drops" sub={`A menu with set quantities that opens and closes on a timer. ${list.data?.subscribers ?? 0} people get a text when one opens.`} actions={<Button size="sm" onClick={() => setEdit({})}>New drop</Button>} />
      <ErrorText error={list.error} />
      {list.data && !list.data.drops.length && <Empty>No drops yet. Make one for a holiday bake or a weekly loaf release.</Empty>}
      <div className="space-y-3">{(list.data?.drops ?? []).map((d: any) => (
        <Card key={d.id} className="p-4 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="flex items-center gap-2 font-semibold">{d.name} <Badge tone={TONE[d.state as keyof typeof TONE]}>{d.state}</Badge>{!d.published && <Badge>hidden</Badge>}</p>
              <p className="text-muted">Opens {new Date(d.opensAt).toLocaleString()} · closes {new Date(d.closesAt).toLocaleString()} · pickup {longDate(d.pickupDate)} ({d.windows.map((w: any) => w.label).join(", ")}){d.announcedAt ? " · list texted" : ""}</p></div>
            <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(`${web}/b/${business.slug}?drop=${d.id}`)}><Copy size={13} /> Link</Button><Button size="sm" variant="secondary" onClick={() => setEdit(d)}>Edit</Button></div>
          </div>
          <ul className="mt-3 grid gap-1 sm:grid-cols-2">{d.items.map((i: any) => <li key={i.serviceId} className="flex justify-between rounded-lg bg-tint px-3 py-1.5"><span>{i.name}</span><span>{i.sold} sold{i.quantity ? ` of ${i.quantity}` : ""}{i.left === 0 && <b className="ml-1 text-danger">sold out</b>}</span></li>)}</ul>
          <p className="mt-2 text-muted">{money(d.items.reduce((a: number, i: any) => a + i.sold * i.price, 0))} so far (base prices)</p>
        </Card>
      ))}</div>
      {edit && <DropModal b={b} value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </>
  );
}

function DropModal({ b, value, onClose, onSaved }: { b: string; value: any; onClose: () => void; onSaved: () => void }) {
  const { business } = useBusiness();
  const services = useApi(`${b}/services`);
  const wins = useApi(`${b}/bakery/windows`);
  const menu = (services.data?.services ?? []).filter((s: any) => s.careType === "event" && s.active && !s.customQuote);
  const today = todayIn(business.timezone);
  const [f, setF] = useState<any>(() => value.id ? { name: value.name, description: value.description, opensAt: local(value.opensAt), closesAt: local(value.closesAt), pickupDate: value.pickupDate, windowIds: value.windowIds, perCustomer: value.perCustomer, published: value.published, items: value.items.map((i: any) => ({ serviceId: i.serviceId, quantity: i.quantity })) }
    : { name: "", description: "", opensAt: `${addDaysIso(today, 2)}T10:00`, closesAt: `${addDaysIso(today, 5)}T18:00`, pickupDate: addDaysIso(today, 6), windowIds: [] as string[], perCustomer: 0, published: true, items: [] as { serviceId: string; quantity: number }[] });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      const body = { ...f, opensAt: new Date(f.opensAt).toISOString(), closesAt: new Date(f.closesAt).toISOString() };
      await api(value.id ? "PUT" : "POST", value.id ? `${b}/bakery/drops/${value.id}` : `${b}/bakery/drops`, body);
      onSaved();
    } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Modal open onClose={onClose} title={value.id ? `Edit ${value.name}` : "New drop"} wide>
      <div className="space-y-4 text-sm">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Holiday loaves" /></Field>
        <Field label="Description"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Orders open"><Input type="datetime-local" value={f.opensAt} onChange={(e) => setF({ ...f, opensAt: e.target.value })} /></Field>
          <Field label="Orders close"><Input type="datetime-local" value={f.closesAt} onChange={(e) => setF({ ...f, closesAt: e.target.value })} /></Field>
          <Field label="Pickup day"><Input type="date" value={f.pickupDate} onChange={(e) => setF({ ...f, pickupDate: e.target.value })} /></Field>
        </div>
        <fieldset><legend className="mb-2 font-medium">Pickup times</legend>
          <div className="flex flex-wrap gap-2">{(wins.data?.windows ?? []).map((w: any) => { const on = f.windowIds.includes(w.id); return <label key={w.id} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5"><input type="checkbox" checked={on} onChange={() => setF({ ...f, windowIds: on ? f.windowIds.filter((x: string) => x !== w.id) : [...f.windowIds, w.id] })} />{w.name}</label>; })}</div>
          <p className="mt-1 text-muted">Add a &ldquo;Drops only&rdquo; time under Pickup times & labels for a special pickup spot.</p>
        </fieldset>
        <div className="space-y-2">
          <p className="font-medium">What&apos;s for sale</p>
          {f.items.map((i: any, k: number) => (
            <div key={k} className="flex items-center gap-2">
              <span className="flex-1">{menu.find((m: any) => m.id === i.serviceId)?.name}</span>
              <Input aria-label="How many" type="number" min={0} value={i.quantity} onChange={(e) => setF({ ...f, items: f.items.map((x: any, j: number) => (j === k ? { ...x, quantity: Number(e.target.value) } : x)) })} className="w-24" />
              <span className="w-20 text-muted">{i.quantity ? "for sale" : "no limit"}</span>
              <button className="text-muted underline" onClick={() => setF({ ...f, items: f.items.filter((_: any, j: number) => j !== k) })}>Remove</button>
            </div>
          ))}
          <Select value="" onChange={(e) => e.target.value && setF({ ...f, items: [...f.items, { serviceId: e.target.value, quantity: 12 }] })}><option value="">+ Add an item</option>{menu.filter((m: any) => !f.items.some((i: any) => i.serviceId === m.id)).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Most per customer" hint="0 = no limit"><Input type="number" min={0} value={f.perCustomer} onChange={(e) => setF({ ...f, perCustomer: Number(e.target.value) })} /></Field>
          <label className="flex items-end gap-2 pb-2"><input type="checkbox" checked={f.published} onChange={(e) => setF({ ...f, published: e.target.checked })} /> Show on my site</label>
        </div>
        <ErrorText error={error} />
        <Button className="w-full" disabled={!f.name || !f.windowIds.length || !f.items.length} onClick={save}>Save drop</Button>
      </div>
    </Modal>
  );
}
