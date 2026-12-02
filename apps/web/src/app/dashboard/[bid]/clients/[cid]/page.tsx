"use client";
import { words } from "@/lib/words";
import { Camera, PawPrint } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, statusTone, Textarea } from "@/components/ui";
import { api, errMsg, uploadImage } from "@/lib/api";
import { PlanList, PlanModal } from "@/components/plans";
import { ClientBilling } from "@/components/client-billing";
import { CareScheduleButton } from "@/components/care";
import Link from "next/link";
import { dateIn, money, STATUS_LABEL } from "@/lib/format";

const emptyPet = { name: "", breed: "", weightLb: "", sex: "", coat: "", groomingNotes: "", medicalNotes: "", behaviorFlags: "", vaccines: [] as { name: string; expiresOn: string }[] };

export default function ClientDetail() {
  const { cid } = useParams<{ cid: string }>();
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const d = useApi(`${b}/clients/${cid}`);
  const [pet, setPet] = useState<any | null>(null);
  const [form, setForm] = useState(emptyPet);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [addr, setAddr] = useState<{ address: string; zip: string; gateCode: string; accessNotes: string } | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [planTick, setPlanTick] = useState(0);
  if (!d.data) return <ErrorText error={d.error} />;
  const { client, pets, appointments } = d.data;
  const today = new Date().toISOString().slice(0, 10);

  const edit = (p: any | "new") => {
    setError(null);
    if (p === "new") { setForm(emptyPet); setPet({ id: null }); return; }
    setForm({ name: p.name, breed: p.breed, weightLb: p.weightLb?.toString() ?? "", sex: p.sex ?? "", coat: p.coat ?? "", groomingNotes: p.groomingNotes, medicalNotes: p.medicalNotes, behaviorFlags: p.behaviorFlags.join(", "), vaccines: p.vaccines });
    setPet(p);
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name: form.name, breed: form.breed, weightLb: form.weightLb ? Number(form.weightLb) : null, sex: form.sex || null, coat: form.coat || null,
      groomingNotes: form.groomingNotes, medicalNotes: form.medicalNotes, behaviorFlags: form.behaviorFlags.split(",").map((s) => s.trim()).filter(Boolean),
      vaccines: form.vaccines.filter((v) => v.name && v.expiresOn),
    };
    try {
      if (pet.id) await api("PATCH", `${b}/pets/${pet.id}`, payload);
      else await api("POST", `${b}/clients/${cid}/pets`, payload);
      setPet(null); d.reload();
    } catch (err) { setError(errMsg(err)); }
  };
  const photo = async (p: any, file: File) => {
    setUploading(p.id);
    try {
      const url = await uploadImage(`${b}/uploads`, file, "pet_photo");
      await api("PATCH", `${b}/pets/${p.id}`, { photoUrl: url });
      d.reload();
    } catch (err) { setError(errMsg(err)); } finally { setUploading(null); }
  };

  return (
    <>
      <PageHeader title={`${client.firstName} ${client.lastName}`} sub={[client.phone, client.email].filter(Boolean).join(" · ")} actions={can("front") && <><Link href={`/dashboard/${business.id}/inbox?client=${client.id}`} className="inline-flex h-9 items-center rounded-lg border border-line bg-white px-3 text-sm">Message</Link><Button onClick={() => edit("new")}>Add pet</Button></>} />
      <ErrorText error={error} />
      {business.kind !== "salon" && business.kind !== "facility" && (
        <Card className="mb-6 flex flex-wrap items-start justify-between gap-3 p-4 text-sm">
          <div>
            <p className="font-semibold">Service address</p>
            <p>{client.address ?? <span className="text-warning">None yet. Add one so visits land on a route.</span>}{client.address && client.lat == null && <span className="text-warning"> · not found on the map</span>}</p>
            {(client.gateCode || client.accessNotes) && <p className="text-muted">{[client.gateCode && `Gate ${client.gateCode}`, client.accessNotes].filter(Boolean).join(" · ")}</p>}
          </div>
          {can("front") && <Button size="sm" variant="secondary" onClick={() => setAddr({ address: client.address ?? "", zip: client.zip ?? "", gateCode: client.gateCode ?? "", accessNotes: client.accessNotes ?? "" })}>Edit</Button>}
        </Card>
      )}
      {business.careTypes.includes("scoop") && (
        <section className="mb-6">
          <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold">{words(business.industry).route}</h2>{can("front") && <Button size="sm" onClick={() => setPlanOpen(true)}>New plan</Button>}</div>
          <PlanList key={planTick} clientId={client.id} />
          <PlanModal open={planOpen} client={client} onClose={() => setPlanOpen(false)} onSaved={() => { setPlanTick((n) => n + 1); d.reload(); }} />
        </section>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {pets.map((p: any) => (
          <Card key={p.id} className="p-4">
            <div className="flex gap-4">
              <label className="relative grid size-20 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl bg-tint" title="Upload photo">
                {p.photoUrl ? <img src={p.photoUrl} alt={p.name} className="size-full object-cover" /> : <PawPrint className="text-muted" />}
                {can("front") && <span className="absolute bottom-1 right-1 grid size-6 place-items-center rounded-full bg-white shadow"><Camera size={12} /></span>}
                {can("front") && <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" className="sr-only" onChange={(e) => e.target.files?.[0] && photo(p, e.target.files[0])} />}
              </label>
              <div className="min-w-0 flex-1 text-sm">
                <div className="flex items-center justify-between"><p className="text-base font-semibold">{p.name}</p><span className="flex gap-2"><CareScheduleButton petId={p.id} petName={p.name} />{can("front") && <Button size="sm" variant="secondary" onClick={() => edit(p)}>Edit</Button>}</span></div>
                <p className="text-muted">{[p.breed, p.weightLb && `${p.weightLb} lb`, p.size, p.coat].filter(Boolean).join(" · ")}</p>
                {uploading === p.id && <p className="text-muted">Uploading…</p>}
                <div className="mt-2 flex flex-wrap gap-1">
                  {p.behaviorFlags.map((f: string) => <Badge key={f} tone="warning">{f}</Badge>)}
                  {p.vaccines.map((v: any) => <Badge key={v.name} tone={v.expiresOn < today ? "danger" : "success"}>{v.name} {v.expiresOn < today ? "expired" : `to ${v.expiresOn}`}</Badge>)}
                </div>
                {p.groomingNotes && <p className="mt-2"><span className="font-semibold">Grooming:</span> {p.groomingNotes}</p>}
                {p.medicalNotes && <p className="mt-1"><span className="font-semibold">Medical:</span> {p.medicalNotes}</p>}
              </div>
            </div>
          </Card>
        ))}
      </div>
      <Modal open={!!addr} onClose={() => setAddr(null)} title="Service address">
        {addr && (
          <form className="space-y-3 text-sm" onSubmit={async (e) => { e.preventDefault(); try { await api("PATCH", `${b}/clients/${cid}`, { address: addr.address || null, zip: addr.zip || null, gateCode: addr.gateCode || null, accessNotes: addr.accessNotes }); setAddr(null); d.reload(); } catch (err) { setError(errMsg(err)); } }}>
            <Field label="Street address"><Input value={addr.address} onChange={(e) => setAddr({ ...addr, address: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="ZIP" hint="Used for service areas"><Input value={addr.zip} onChange={(e) => setAddr({ ...addr, zip: e.target.value })} /></Field>
              <Field label="Gate code"><Input value={addr.gateCode} onChange={(e) => setAddr({ ...addr, gateCode: e.target.value })} /></Field>
            </div>
            <Field label="Access notes" hint={words(business.industry).accessHint}><Textarea value={addr.accessNotes} onChange={(e) => setAddr({ ...addr, accessNotes: e.target.value })} /></Field>
            <Button type="submit" className="w-full">Save</Button>
          </form>
        )}
      </Modal>
      <ClientBilling clientId={client.id} />
      <h2 className="mb-3 mt-8 font-semibold">Visit history</h2>
      <Card className="divide-y divide-line text-sm">
        {appointments.length === 0 && <p className="p-4 text-muted">No visits yet.</p>}
        {appointments.map((a: any) => (
          <div key={a.id} className="flex justify-between px-4 py-3">
            <span>{a.startsAt ? dateIn(a.startsAt, business.timezone) : a.checkIn} · {a.items.map((i: any) => i.name).join(", ")}{a.proofPhotoUrl && <> · <a className="underline" href={a.proofPhotoUrl} target="_blank" rel="noreferrer">photo</a></>}</span>
            <span className="flex items-center gap-3">{money(a.subtotal)} <Badge tone={statusTone(a.status)}>{STATUS_LABEL[a.status]}</Badge></span>
          </div>
        ))}
      </Card>
      <Modal open={!!pet} onClose={() => setPet(null)} title={pet?.id ? `Edit ${form.name}` : "Add pet"} wide>
        <form onSubmit={save} className="grid grid-cols-2 gap-3 text-sm">
          <Field label="Name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Breed"><Input value={form.breed} onChange={(e) => setForm({ ...form, breed: e.target.value })} /></Field>
          <Field label="Weight (lb)" hint="Sets the size used for pricing"><Input inputMode="decimal" value={form.weightLb} onChange={(e) => setForm({ ...form, weightLb: e.target.value })} /></Field>
          <Field label="Sex"><Select value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}><option value="">—</option><option value="male">Male</option><option value="female">Female</option></Select></Field>
          <Field label="Coat"><Input value={form.coat} onChange={(e) => setForm({ ...form, coat: e.target.value })} placeholder="Double, curly…" /></Field>
          <Field label="Behavior flags" hint="Comma-separated, e.g. bites, nervous with dryer"><Input value={form.behaviorFlags} onChange={(e) => setForm({ ...form, behaviorFlags: e.target.value })} /></Field>
          <div className="col-span-2"><Field label="Grooming notes"><Textarea value={form.groomingNotes} onChange={(e) => setForm({ ...form, groomingNotes: e.target.value })} placeholder="#7 blade body, scissor face, short feet" /></Field></div>
          <div className="col-span-2"><Field label="Medical notes"><Textarea value={form.medicalNotes} onChange={(e) => setForm({ ...form, medicalNotes: e.target.value })} /></Field></div>
          <div className="col-span-2 space-y-2">
            <p className="font-semibold">Vaccines</p>
            {form.vaccines.map((v, i) => (
              <div key={i} className="flex gap-2">
                <Input placeholder="Rabies" value={v.name} onChange={(e) => setForm({ ...form, vaccines: form.vaccines.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <Input type="date" value={v.expiresOn} onChange={(e) => setForm({ ...form, vaccines: form.vaccines.map((x, j) => (j === i ? { ...x, expiresOn: e.target.value } : x)) })} />
                <Button type="button" variant="ghost" onClick={() => setForm({ ...form, vaccines: form.vaccines.filter((_, j) => j !== i) })}>Remove</Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="secondary" onClick={() => setForm({ ...form, vaccines: [...form.vaccines, { name: "", expiresOn: "" }] })}>Add vaccine</Button>
          </div>
          <div className="col-span-2"><ErrorText error={error} /></div>
          <Button type="submit" className="col-span-2">Save pet</Button>
        </form>
      </Modal>
    </>
  );
}
