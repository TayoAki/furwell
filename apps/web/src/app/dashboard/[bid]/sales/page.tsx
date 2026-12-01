"use client";
import clsx from "clsx";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { centsFromInput, dollarsForInput, money } from "@/lib/format";

const TABS = ["Invoices", "Retail", "Packages", "Memberships"] as const;

export default function Sales() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Invoices");
  return (
    <>
      <PageHeader title="Sales" sub="Invoices, retail stock, prepaid packages and memberships." />
      <div className="mb-5 flex gap-2">{TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={clsx("h-9 rounded-full px-4 text-sm", tab === t ? "bg-ink text-white" : "border border-line bg-white")}>{t}</button>)}</div>
      {tab === "Invoices" && <Invoices />}
      {tab === "Retail" && <Retail />}
      {tab === "Packages" && <Packages />}
      {tab === "Memberships" && <Memberships />}
    </>
  );
}

function Invoices() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [status, setStatus] = useState("");
  const list = useApi(`${b}/invoices${status ? `?status=${status}` : ""}`);
  const [make, setMake] = useState<any | null>(null);
  const [q, setQ] = useState("");
  const clients = useApi(make ? `${b}/clients?q=${encodeURIComponent(q)}&limit=6` : null);
  const [error, setError] = useState<string | null>(null);
  const rows: any[] = list.data?.invoices ?? [];
  const pay = async (id: string, method: string) => { try { await api("POST", `${b}/invoices/${id}/pay`, { method }); list.reload(); } catch (e) { setError(errMsg(e)); } };
  return (
    <>
      <div className="mb-3 flex justify-between"><Select className="h-9 w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="open">Open</option><option value="paid">Paid</option><option value="void">Void</option></Select><Button onClick={() => setMake({ client: null, lines: [{ name: "", qty: 1, price: "" }], dueDate: "" })}>New invoice</Button></div>
      <ErrorText error={error} />
      {rows.length === 0 ? <Empty>Invoices are created at checkout, or send one here.</Empty> : (
        <Card className="divide-y divide-line text-sm">{rows.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span><span className="font-semibold">#{i.number}</span> · {i.client ? `${i.client.firstName} ${i.client.lastName}` : "—"} · {new Date(i.createdAt).toLocaleDateString()}</span>
            <span className="flex items-center gap-3">{money(i.total)}{i.tip ? ` (tip ${money(i.tip)})` : ""}<Badge tone={i.status === "paid" ? "success" : i.status === "void" ? "danger" : "warning"}>{i.status}</Badge>
              {i.status === "open" && <><Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(i.url)}>Copy pay link</Button><Button size="sm" variant="ghost" onClick={() => pay(i.id, "cash")}>Mark paid (cash)</Button></>}</span>
          </div>
        ))}</Card>
      )}
      <Modal open={!!make} onClose={() => setMake(null)} title="New invoice" wide>
        {make && <div className="space-y-3 text-sm">
          {!make.client ? <>
            <Input autoFocus placeholder="Search clients" value={q} onChange={(e) => setQ(e.target.value)} />
            {(clients.data?.clients ?? []).map((c: any) => <button key={c.id} onClick={() => setMake({ ...make, client: c })} className="block w-full rounded px-2 py-1.5 text-left hover:bg-tint">{c.firstName} {c.lastName} <span className="text-muted">{c.email ?? c.phone}</span></button>)}
          </> : <>
            <p>To <span className="font-semibold">{make.client.firstName} {make.client.lastName}</span></p>
            {make.lines.map((l: any, i: number) => (
              <div key={i} className="grid grid-cols-[1fr_70px_100px] gap-2">
                <Input placeholder="Item" value={l.name} onChange={(e) => setMake({ ...make, lines: make.lines.map((x: any, j: number) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <Input type="number" min={1} value={l.qty} onChange={(e) => setMake({ ...make, lines: make.lines.map((x: any, j: number) => (j === i ? { ...x, qty: Number(e.target.value) } : x)) })} />
                <Input placeholder="$" inputMode="decimal" value={l.price} onChange={(e) => setMake({ ...make, lines: make.lines.map((x: any, j: number) => (j === i ? { ...x, price: e.target.value } : x)) })} />
              </div>
            ))}
            <Button size="sm" variant="secondary" onClick={() => setMake({ ...make, lines: [...make.lines, { name: "", qty: 1, price: "" }] })}>Add line</Button>
            <Field label="Due"><Input type="date" value={make.dueDate} onChange={(e) => setMake({ ...make, dueDate: e.target.value })} /></Field>
            <ErrorText error={error} />
            <Button className="w-full" onClick={async () => { try { await api("POST", `${b}/invoices`, { clientId: make.client.id, dueDate: make.dueDate || undefined, lines: make.lines.filter((l: any) => l.name).map((l: any) => ({ name: l.name, qty: l.qty, unitPrice: centsFromInput(l.price) })) }); setMake(null); list.reload(); } catch (e) { setError(errMsg(e)); } }}>Create & send</Button>
          </>}
        </div>}
      </Modal>
    </>
  );
}

function Retail() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/products`);
  const [edit, setEdit] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows: any[] = list.data?.products ?? [];
  const save = async () => {
    const body = { name: edit.name, sku: edit.sku || null, price: centsFromInput(edit.price), cost: centsFromInput(edit.cost), stock: Number(edit.stock), lowStock: Number(edit.lowStock), taxable: edit.taxable, active: edit.active };
    try { await (edit.id ? api("PATCH", `${b}/products/${edit.id}`, body) : api("POST", `${b}/products`, body)); setEdit(null); list.reload(); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <>
      <div className="mb-3 flex justify-end"><Button onClick={() => setEdit({ name: "", sku: "", price: "", cost: "", stock: 0, lowStock: 3, taxable: true, active: true })}>Add product</Button></div>
      {rows.length === 0 ? <Empty>Add shampoos, bandanas, treats… They're sold at checkout and stock counts down.</Empty> : (
        <Card className="divide-y divide-line text-sm">{rows.map((p) => (
          <button key={p.id} onClick={() => setEdit({ ...p, price: dollarsForInput(p.price), cost: dollarsForInput(p.cost) })} className="flex w-full justify-between px-4 py-3 text-left hover:bg-tint">
            <span className="font-semibold">{p.name} {!p.active && <Badge>off</Badge>}</span>
            <span className="flex gap-4 text-muted"><span>{money(p.price)}</span><span className={p.stock <= p.lowStock ? "font-semibold text-danger" : ""}>{p.stock} in stock{p.stock <= p.lowStock ? " · reorder" : ""}</span></span>
          </button>
        ))}</Card>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit product" : "New product"}>
        {edit && <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="col-span-2"><Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field></div>
          <Field label="Price $"><Input inputMode="decimal" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} /></Field>
          <Field label="Cost $"><Input inputMode="decimal" value={edit.cost} onChange={(e) => setEdit({ ...edit, cost: e.target.value })} /></Field>
          <Field label="In stock"><Input type="number" value={edit.stock} onChange={(e) => setEdit({ ...edit, stock: e.target.value })} /></Field>
          <Field label="Reorder at"><Input type="number" value={edit.lowStock} onChange={(e) => setEdit({ ...edit, lowStock: e.target.value })} /></Field>
          <Field label="SKU"><Input value={edit.sku ?? ""} onChange={(e) => setEdit({ ...edit, sku: e.target.value })} /></Field>
          <div className="flex items-end gap-4 pb-2"><label className="flex items-center gap-1.5"><input type="checkbox" checked={edit.taxable} onChange={(e) => setEdit({ ...edit, taxable: e.target.checked })} />Taxable</label><label className="flex items-center gap-1.5"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Active</label></div>
          <div className="col-span-2"><ErrorText error={error} /><Button className="w-full" disabled={!edit.name || !edit.price} onClick={save}>Save</Button></div>
        </div>}
      </Modal>
    </>
  );
}

function Packages() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/packages`);
  const svc = useApi(`${b}/services`);
  const [f, setF] = useState({ name: "", price: "", serviceId: "", qty: 5, validDays: 365 });
  const [error, setError] = useState<string | null>(null);
  const services: any[] = (svc.data?.services ?? []).filter((s: any) => !s.isAddon);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="divide-y divide-line text-sm">
        <h2 className="px-4 py-3 font-semibold">Packages</h2>
        {(list.data?.packages ?? []).length === 0 && <p className="p-4 text-muted">None yet. Sell them from a client's page.</p>}
        {(list.data?.packages ?? []).map((p: any) => <div key={p.id} className="flex justify-between px-4 py-3"><span className="font-semibold">{p.name}</span><span className="text-muted">{money(p.price)} · {p.items.map((i: any) => `${i.qty}× ${services.find((s) => s.id === i.serviceId)?.name ?? "service"}`).join(", ")} · {p.validDays} days</span></div>)}
      </Card>
      <Card className="space-y-3 p-5 text-sm">
        <h2 className="font-semibold">New package</h2>
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="5 full grooms (save 20%)" /></Field>
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2"><Field label="Service"><Select value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })}><option value="">Choose…</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field></div>
          <Field label="How many"><Input type="number" min={1} value={f.qty} onChange={(e) => setF({ ...f, qty: Number(e.target.value) })} /></Field>
          <Field label="Price $"><Input inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
          <Field label="Valid (days)"><Input type="number" value={f.validDays} onChange={(e) => setF({ ...f, validDays: Number(e.target.value) })} /></Field>
        </div>
        <ErrorText error={error} />
        <Button disabled={!f.name || !f.serviceId || !f.price} onClick={async () => { try { await api("POST", `${b}/packages`, { name: f.name, price: centsFromInput(f.price), validDays: f.validDays, items: [{ serviceId: f.serviceId, qty: f.qty }] }); setF({ ...f, name: "", price: "" }); list.reload(); } catch (e) { setError(errMsg(e)); } }}>Create package</Button>
      </Card>
    </div>
  );
}

function Memberships() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/membership-plans`);
  const svc = useApi(`${b}/services`);
  const [f, setF] = useState({ name: "", monthlyPrice: "", discountPct: 10, includedServiceId: "", includedPerMonth: 0 });
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="divide-y divide-line text-sm">
        <h2 className="px-4 py-3 font-semibold">Membership plans</h2>
        {(list.data?.plans ?? []).length === 0 && <p className="p-4 text-muted">None yet. Members are billed monthly to their card on file.</p>}
        {(list.data?.plans ?? []).map((p: any) => <div key={p.id} className="flex justify-between px-4 py-3"><span className="font-semibold">{p.name}</span><span className="text-muted">{money(p.monthlyPrice)}/mo · {p.discountPct}% off{p.includedPerMonth ? ` · ${p.includedPerMonth} included/mo` : ""} · {p.members} members</span></div>)}
      </Card>
      <Card className="space-y-3 p-5 text-sm">
        <h2 className="font-semibold">New plan</h2>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Fresh Club" /></Field></div>
          <Field label="Monthly $"><Input inputMode="decimal" value={f.monthlyPrice} onChange={(e) => setF({ ...f, monthlyPrice: e.target.value })} /></Field>
          <Field label="Discount on everything %"><Input type="number" value={f.discountPct} onChange={(e) => setF({ ...f, discountPct: Number(e.target.value) })} /></Field>
          <Field label="Included service"><Select value={f.includedServiceId} onChange={(e) => setF({ ...f, includedServiceId: e.target.value })}><option value="">None</option>{(svc.data?.services ?? []).filter((s: any) => !s.isAddon).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Included per month"><Input type="number" min={0} value={f.includedPerMonth} onChange={(e) => setF({ ...f, includedPerMonth: Number(e.target.value) })} /></Field>
        </div>
        <ErrorText error={error} />
        <Button disabled={!f.name || !f.monthlyPrice} onClick={async () => { try { await api("POST", `${b}/membership-plans`, { ...f, monthlyPrice: centsFromInput(f.monthlyPrice), includedServiceId: f.includedServiceId || null }); setF({ ...f, name: "", monthlyPrice: "" }); list.reload(); } catch (e) { setError(errMsg(e)); } }}>Create plan</Button>
      </Card>
    </div>
  );
}
