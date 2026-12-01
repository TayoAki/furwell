"use client";
import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

const TABS = ["Campaigns", "Automations", "Waitlist", "Leads", "Vaccines"] as const;

export default function Marketing() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Campaigns");
  return (
    <>
      <PageHeader title="Marketing" sub="Bring clients back: texts, automatic reminders, leads and vaccine follow-ups." />
      <div className="mb-5 flex gap-2">{TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={clsx("h-9 rounded-full px-4 text-sm", tab === t ? "bg-ink text-white" : "border border-line bg-white")}>{t}</button>)}</div>
      {tab === "Campaigns" && <Campaigns />}
      {tab === "Automations" && <Automations />}
      {tab === "Waitlist" && <Waitlist />}
      {tab === "Leads" && <Leads />}
      {tab === "Vaccines" && <Vaccines />}
    </>
  );
}

function Campaigns() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/campaigns`);
  const [f, setF] = useState({ name: "", body: "Hi {firstName}! ", lapsedDays: "", activeDays: "", hasUpcoming: "", careType: "", tag: "", vaccineDue: false });
  const [preview, setPreview] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const segment = () => ({
    ...(f.lapsedDays ? { lapsedDays: Number(f.lapsedDays) } : {}), ...(f.activeDays ? { activeDays: Number(f.activeDays) } : {}),
    ...(f.hasUpcoming ? { hasUpcoming: f.hasUpcoming === "yes" } : {}), ...(f.careType ? { careType: f.careType } : {}), ...(f.tag ? { tag: f.tag } : {}), ...(f.vaccineDue ? { vaccineDue: true } : {}),
  });
  const check = async () => { setError(null); try { setPreview(await api("POST", `${b}/segments/preview`, { segment: segment() })); } catch (e) { setError(errMsg(e)); } };
  const send = async () => {
    if (!confirm(`Send to ${preview?.count ?? "this"} client(s)?`)) return;
    setError(null);
    try { const r = await api("POST", `${b}/campaigns`, { name: f.name, body: f.body, segment: segment() }); setSent(`Sent to ${r.campaign.sentCount} · skipped ${r.campaign.skippedCount}`); list.reload(); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="space-y-4 p-5 text-sm">
        <h2 className="font-semibold">New text campaign</h2>
        <Field label="Name (for you)"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="December openings" /></Field>
        <Field label="Message" hint={`${f.body.length}/640 · {firstName} and {business} are filled in · “Reply STOP to opt out” is added`}><Textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <p className="font-semibold">Who gets it <span className="font-normal text-muted">(only clients who opted in to marketing)</span></p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Haven't visited in (days)"><Input type="number" value={f.lapsedDays} onChange={(e) => setF({ ...f, lapsedDays: e.target.value })} /></Field>
          <Field label="Visited within (days)"><Input type="number" value={f.activeDays} onChange={(e) => setF({ ...f, activeDays: e.target.value })} /></Field>
          <Field label="Next booking"><Select value={f.hasUpcoming} onChange={(e) => setF({ ...f, hasUpcoming: e.target.value })}><option value="">Any</option><option value="no">Nothing booked</option><option value="yes">Has a booking</option></Select></Field>
          <Field label="Service type"><Select value={f.careType} onChange={(e) => setF({ ...f, careType: e.target.value })}><option value="">Any</option>{business.careTypes.map((c: string) => <option key={c} value={c}>{c}</option>)}</Select></Field>
          <Field label="Tag"><Input value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })} placeholder="vip" /></Field>
          <label className="flex items-center gap-2 pt-6"><input type="checkbox" checked={f.vaccineDue} onChange={(e) => setF({ ...f, vaccineDue: e.target.checked })} /> Vaccine due</label>
        </div>
        <ErrorText error={error} />
        {preview && <p>{preview.count} client{preview.count === 1 ? "" : "s"}: {preview.sample.slice(0, 6).map((s: any) => s.name).join(", ")}{preview.count > 6 ? "…" : ""}</p>}
        {sent && <p className="text-success">{sent}</p>}
        <div className="flex gap-2"><Button variant="secondary" onClick={check}>Preview audience</Button><Button disabled={!f.name || f.body.length < 5 || !preview?.count} onClick={send}>Send now</Button></div>
      </Card>
      <Card className="divide-y divide-line text-sm">
        <h2 className="px-4 py-3 font-semibold">Sent</h2>
        {(list.data?.campaigns ?? []).length === 0 && <p className="p-4 text-muted">No campaigns yet.</p>}
        {(list.data?.campaigns ?? []).map((c: any) => (
          <div key={c.id} className="px-4 py-3"><p className="font-semibold">{c.name} <span className="font-normal text-muted">· {c.sentAt ? new Date(c.sentAt).toLocaleDateString() : "draft"}</span></p><p className="truncate text-muted">{c.body}</p><p className="text-xs">{c.sentCount} sent · {c.skippedCount} skipped</p></div>
        ))}
      </Card>
    </div>
  );
}

function Automations() {
  const { business, reload } = useBusiness();
  const s = business.settings;
  const [f, setF] = useState({ reminderHours: s.reminderHours, reviewRequests: s.reviewRequests, rebookWeeks: s.rebookWeeks, vaccineAlerts: s.vaccineAlerts, abandonedRecovery: s.abandonedRecovery });
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => { await api("PATCH", `/businesses/${business.id}`, { settings: f }); await reload(); setMsg("Saved."); };
  const run = async () => { const r = await api("POST", `/businesses/${business.id}/automations/run`, {}); setMsg(`Sent now: ${Object.entries(r.sent).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(", ") || "nothing due"}.`); };
  return (
    <Card className="max-w-2xl divide-y divide-line text-sm">
      <Row title="Visit reminders" sub="Text before each visit. 0 = off."><span className="flex items-center gap-2"><Input type="number" className="h-8 w-20" value={f.reminderHours} onChange={(e) => setF({ ...f, reminderHours: Number(e.target.value) })} /> hours</span></Row>
      <Row title="Review requests" sub="The day after a completed visit, with a link to review you."><input type="checkbox" checked={f.reviewRequests} onChange={(e) => setF({ ...f, reviewRequests: e.target.checked })} /></Row>
      <Row title="Rebook nudges" sub="When a client is due and has nothing booked. 0 = off."><span className="flex items-center gap-2"><Input type="number" className="h-8 w-20" value={f.rebookWeeks} onChange={(e) => setF({ ...f, rebookWeeks: Number(e.target.value) })} /> weeks</span></Row>
      <Row title="Vaccine alerts" sub="When a pet's vaccine expires before an upcoming visit."><input type="checkbox" checked={f.vaccineAlerts} onChange={(e) => setF({ ...f, vaccineAlerts: e.target.checked })} /></Row>
      <Row title="Abandoned booking recovery" sub="Email people who started booking online but didn't finish."><input type="checkbox" checked={f.abandonedRecovery} onChange={(e) => setF({ ...f, abandonedRecovery: e.target.checked })} /></Row>
      <div className="flex items-center gap-3 px-4 py-3"><Button onClick={save}>Save</Button><Button variant="secondary" onClick={run}>Run now</Button>{msg && <span className="text-muted">{msg}</span>}</div>
      <p className="px-4 py-3 text-xs text-muted">Automations run every 10 minutes and never send the same message twice. Membership renewals are charged automatically too.</p>
    </Card>
  );
}

function Leads() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/leads`);
  const [add, setAdd] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const set = async (id: string, patch: any) => { await api("PATCH", `${b}/leads/${id}`, patch); list.reload(); };
  const rows: any[] = list.data?.leads ?? [];
  return (
    <>
      <div className="mb-3 flex justify-end"><Button onClick={() => setAdd({ name: "", phone: "", email: "", interest: "", source: "phone" })}>Add lead</Button></div>
      {rows.length === 0 ? <Empty>Leads from your booking page's “Ask a question” form, the AI receptionist and calls you log show up here.</Empty> : (
        <Card className="divide-y divide-line text-sm">
          {rows.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div><p className="font-semibold">{l.name} <Badge>{l.source}</Badge></p><p className="text-muted">{[l.phone, l.email].filter(Boolean).join(" · ")}</p>{l.interest && <p>{l.interest}</p>}</div>
              <div className="flex items-center gap-2">
                <Select className="h-8 w-32" value={l.status} onChange={(e) => set(l.id, { status: e.target.value })}>{["new", "contacted", "won", "lost"].map((s) => <option key={s}>{s}</option>)}</Select>
                {l.clientId ? <Link className="text-sm underline" href={`/dashboard/${business.id}/clients/${l.clientId}`}>Client</Link> : <Button size="sm" variant="secondary" onClick={async () => { const r = await api("POST", `${b}/leads/${l.id}/convert`, {}); router.push(`/dashboard/${business.id}/clients/${r.clientId}`); }}>Make client</Button>}
              </div>
            </div>
          ))}
        </Card>
      )}
      <Modal open={!!add} onClose={() => setAdd(null)} title="New lead">
        {add && <div className="space-y-3 text-sm">
          {(["name", "phone", "email"] as const).map((k) => <Field key={k} label={k[0]!.toUpperCase() + k.slice(1)}><Input value={add[k]} onChange={(e) => setAdd({ ...add, [k]: e.target.value })} /></Field>)}
          <Field label="Looking for"><Textarea value={add.interest} onChange={(e) => setAdd({ ...add, interest: e.target.value })} /></Field>
          <ErrorText error={error} />
          <Button className="w-full" disabled={!add.name} onClick={async () => { try { await api("POST", `${b}/leads`, { ...add, email: add.email || null, phone: add.phone || null }); setAdd(null); list.reload(); } catch (e) { setError(errMsg(e)); } }}>Save</Button>
        </div>}
      </Modal>
    </>
  );
}

function Vaccines() {
  const { business } = useBusiness();
  const v = useApi(`/businesses/${business.id}/vaccines?days=30`);
  const rows: any[] = v.data?.vaccines ?? [];
  return rows.length === 0 ? <Empty>No vaccines expired or expiring in the next 30 days.</Empty> : (
    <Card className="divide-y divide-line text-sm">
      {rows.map((r, i) => (
        <Link key={i} href={`/dashboard/${business.id}/clients/${r.clientId}`} className="flex justify-between px-4 py-3 hover:bg-tint">
          <span><span className="font-semibold">{r.pet}</span> · {r.client}</span>
          <span className={r.expired ? "text-danger" : "text-warning"}>{r.vaccine} {r.expired ? "expired" : "expires"} {r.expiresOn}{r.nextVisit ? ` · visit ${r.nextVisit}` : ""}</span>
        </Link>
      ))}
    </Card>
  );
}

/** One settings row. Defined at module level so inputs keep focus while typing. */
function Row({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-4 px-4 py-3"><div><p className="font-semibold">{title}</p><p className="text-muted">{sub}</p></div>{children}</div>;
}

function Waitlist() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/waitlist`);
  const rows: any[] = list.data?.waitlist ?? [];
  return (
    <>
      <p className="mb-3 text-sm text-muted">When a grooming visit is cancelled, the opening is texted to the first person here whose request fits. They have {business.settings.waitlistOfferMinutes} minutes to reply YES, then it moves to the next person.</p>
      {rows.length === 0 ? <Empty>Nobody on the waitlist. Customers join from your booking page when a day is full.</Empty> : (
        <Card className="divide-y divide-line text-sm">{rows.map((w) => (
          <div key={w.id} className="flex items-center justify-between px-4 py-3">
            <span><span className="font-semibold">{w.client}</span> · {w.dateFrom}{w.dateTo !== w.dateFrom ? ` to ${w.dateTo}` : ""} · {w.partOfDay}</span>
            <span className="flex items-center gap-2">{w.status === "offered" ? <Badge tone="warning">offered {new Date(w.offer.start).toLocaleString([], { timeZone: business.timezone, weekday: "short", hour: "numeric", minute: "2-digit" })}</Badge> : <Badge>waiting</Badge>}
              <Button size="sm" variant="ghost" onClick={async () => { await api("DELETE", `${b}/waitlist/${w.id}`); list.reload(); }}>Remove</Button></span>
          </div>
        ))}</Card>
      )}
    </>
  );
}
