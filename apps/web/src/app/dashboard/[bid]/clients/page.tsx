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
      <PageHeader title="Clients & pets" actions={can("front") && <Button onClick={() => setAdding(true)}>Add client</Button>} />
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
