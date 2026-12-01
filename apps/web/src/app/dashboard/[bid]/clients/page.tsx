"use client";
import Link from "next/link";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

export default function Clients() {
  const { business, can } = useBusiness();
  const [q, setQ] = useState("");
  const list = useApi(`/businesses/${business.id}/clients?q=${encodeURIComponent(q)}&limit=100`);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [f, setF] = useState({ firstName: "", lastName: "", email: "", phone: "", address: "", gateCode: "" });
  const [error, setError] = useState<string | null>(null);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("POST", `/businesses/${business.id}/clients`, { ...f, email: f.email || null, phone: f.phone || null, address: f.address || null, gateCode: f.gateCode || null });
      setAdding(false); setF({ firstName: "", lastName: "", email: "", phone: "", address: "", gateCode: "" }); list.reload();
    } catch (err) { setError(errMsg(err)); }
  };
  const rows: any[] = list.data?.clients ?? [];
  return (
    <>
      <PageHeader title="Clients & pets" actions={can("front") && <><Button variant="secondary" onClick={() => setImporting(true)}>Import CSV</Button><Button onClick={() => setAdding(true)}>Add client</Button></>} />
      <ImportModal open={importing} onClose={() => { setImporting(false); list.reload(); }} />
      <Input placeholder="Search by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} className="mb-4 max-w-md" />
      <ErrorText error={list.error} />
      {rows.length === 0 ? <Empty>No clients yet. They appear here when they book, or add one yourself.</Empty> : (
        <Card className="divide-y divide-line">
          {rows.map((c) => (
            <Link key={c.id} href={`/dashboard/${business.id}/clients/${c.id}`} className="flex items-center justify-between px-4 py-3 text-sm hover:bg-tint">
              <span><span className="font-semibold">{c.firstName} {c.lastName}</span> <span className="text-muted">{c.phone ?? c.email ?? ""}</span></span>
              <span className="text-muted">{c.pets.map((p: any) => p.name).join(", ") || "No pets"}</span>
            </Link>
          ))}
        </Card>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="Add client">
        <form onSubmit={add} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="First name"><Input required value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
            <Field label="Last name"><Input value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
          </div>
          <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Mobile" hint="For on-my-way and visit texts"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          {business.kind !== "salon" && business.kind !== "facility" && (
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2"><Field label="Service address"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="123 Main St, Austin TX 78701" /></Field></div>
              <Field label="Gate code"><Input value={f.gateCode} onChange={(e) => setF({ ...f, gateCode: e.target.value })} /></Field>
            </div>
          )}
          <ErrorText error={error} />
          <Button type="submit" className="w-full">Save</Button>
        </form>
      </Modal>
    </>
  );
}

/** Import clients & pets from MoeGo, Gingr, Square or a spreadsheet. Preview first, then import. */
function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { business } = useBusiness();
  const [csv, setCsv] = useState("");
  const [res, setRes] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (dryRun: boolean) => {
    setBusy(true); setError(null);
    try { setRes(await api("POST", `/businesses/${business.id}/import/clients`, { csv, dryRun })); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Import clients & pets" wide>
      <div className="space-y-3 text-sm">
        <p className="text-muted">Export clients from your old software as CSV. We match columns like First Name, Last Name, Email, Phone, Address, Zip, Pet Name, Breed and Weight, and merge with existing clients by email or phone.</p>
        <input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setCsv(await f.text()); setRes(null); } }} />
        <ErrorText error={error} />
        {res && (
          <div className="rounded-lg bg-tint p-3">
            <p className="font-semibold">{res.dryRun ? "Preview" : "Imported"}: {res.created} new clients, {res.matched} matched, {res.pets} pets{res.skipped ? `, ${res.skipped} skipped` : ""}</p>
            <p className="text-xs text-muted">Columns found: {res.columns.join(", ")}</p>
            {res.dryRun && <ul className="mt-2 space-y-0.5 text-xs">{res.preview.map((p: any, i: number) => <li key={i}>{p.name} · {p.email || p.phone || "no contact"} · {p.pets.join(", ") || "no pets"} → {p.action}</li>)}</ul>}
            {res.errors.length > 0 && <p className="mt-2 text-xs text-danger">{res.errors.slice(0, 5).join(" · ")}</p>}
          </div>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" disabled={!csv || busy} onClick={() => run(true)}>Preview</Button>
          <Button disabled={!csv || busy || !res?.dryRun} onClick={() => run(false)}>Import</Button>
        </div>
      </div>
    </Modal>
  );
}
