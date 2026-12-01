"use client";
import { PlanGate } from "@/components/plan-gate";
import clsx from "clsx";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { todayIn } from "@/lib/format";
import { addDaysIso } from "@furwell/core";

export default function AiPage() {
  const { business, reload, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const status = useApi(`${b}/ai/status`);
  const convos = useApi(`${b}/ai/conversations`);
  const [on, setOn] = useState<boolean>(business.settings.aiReceptionist);
  const [notes, setNotes] = useState<string>(business.settings.aiInstructions ?? "");
  const [chat, setChat] = useState<{ role: string; text: string }[]>([]);
  const [cid, setCid] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = status.data?.available;
  const save = async () => { await api("PATCH", b, { settings: { aiReceptionist: on, aiInstructions: notes } }); await reload(); };
  const ask = async () => {
    const m = msg; setMsg(""); setChat((c) => [...c, { role: "user", text: m }]); setBusy(true); setError(null);
    try { const r = await api("POST", `${b}/ai/test`, { message: m, conversationId: cid }); setCid(r.conversationId); setChat((c) => [...c, { role: "assistant", text: r.reply }]); convos.reload(); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <PlanGate feature="aiReceptionist" what="The AI receptionist" />
      <PageHeader title="AI assistant" sub="A receptionist that answers texts and website chat, and scheduling help that finds the best times." />
      {!live && status.data && <p className="mb-4 rounded-lg bg-warning-tint p-3 text-sm">AI isn't connected yet. Add ANTHROPIC_API_KEY to the API service to switch it on. Scheduling suggestions and gap-filling below work without it.</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        {can("manage") && (
          <Card className="space-y-4 p-5 text-sm">
            <h2 className="font-semibold">Receptionist</h2>
            <label className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} disabled={!live} /> Answer customer texts and the chat on my booking page</label>
            <Field label="Notes for the assistant" hint="House rules, parking, what to say about matted coats…"><Textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="We don't groom cats. Matted dogs may need a shave-down ($20 extra). Park on the street." /></Field>
            <Button onClick={save}>Save</Button>
            <p className="text-xs text-muted">It answers from your services, prices, hours and real availability, books times as requests your team confirms, and passes anything else to Leads.</p>
          </Card>
        )}
        <Card className="flex flex-col p-5 text-sm">
          <h2 className="mb-3 font-semibold">Try it</h2>
          <div className="mb-3 min-h-48 flex-1 space-y-2 overflow-y-auto">
            {chat.length === 0 && <p className="text-muted">Ask what a customer would: “How much for a doodle? Can you do Tuesday morning?”</p>}
            {chat.map((m, i) => <div key={i} className={clsx("flex", m.role === "user" ? "justify-end" : "")}><p className={clsx("max-w-[80%] whitespace-pre-wrap rounded-2xl px-3 py-2", m.role === "user" ? "bg-ink text-white" : "bg-tint")}>{m.text}</p></div>)}
            {busy && <p className="text-muted">Thinking…</p>}
          </div>
          <ErrorText error={error} />
          <div className="flex gap-2"><Input value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => e.key === "Enter" && msg.trim() && ask()} disabled={!live} /><Button disabled={!msg.trim() || busy || !live} onClick={ask}>Send</Button></div>
        </Card>
        <FindTime />
        <Gaps />
        <Card className="divide-y divide-line text-sm lg:col-span-2">
          <h2 className="px-4 py-3 font-semibold">Recent conversations</h2>
          {(convos.data?.conversations ?? []).length === 0 && <p className="p-4 text-muted">None yet.</p>}
          {(convos.data?.conversations ?? []).map((c: any) => (
            <details key={c.id} className="px-4 py-3">
              <summary className="cursor-pointer"><span className="font-semibold">{c.channel === "sms" ? "Text" : "Web chat"}</span> · {new Date(c.updatedAt).toLocaleString()} {c.outcome && <Badge tone={c.outcome === "booked" ? "success" : "neutral"}>{c.outcome}</Badge>}</summary>
              <div className="mt-2 space-y-1">{c.turns.map((t: any, i: number) => <p key={i}><span className="font-semibold">{t.role === "user" ? "Customer" : "Assistant"}:</span> {t.text}</p>)}</div>
            </details>
          ))}
        </Card>
      </div>
    </>
  );
}

function FindTime() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [q, setQ] = useState("");
  const [client, setClient] = useState<any | null>(null);
  const clients = useApi(!client && q ? `${b}/clients?q=${encodeURIComponent(q)}&limit=5` : null);
  const services = useApi(`${b}/services`);
  const [serviceId, setServiceId] = useState("");
  const [text, setText] = useState("");
  const [res, setRes] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = async () => { setError(null); try { setRes(await api("POST", `${b}/ai/suggest`, { clientId: client.id, serviceIds: [serviceId], text })); } catch (e) { setError(errMsg(e)); } };
  const book = async (s: any) => {
    try { await api("POST", `${b}/appointments`, { careType: "grooming", clientId: client.id, petIds: client.pets.map((p: any) => p.id), serviceIds: [serviceId], start: s.start, staffId: s.staffId }); setRes({ ...res, booked: s.label }); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Card className="space-y-3 p-5 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><Sparkles size={16} /> Find the best time</h2>
      {!client ? <>
        <Input placeholder="Client name" value={q} onChange={(e) => setQ(e.target.value)} />
        {(clients.data?.clients ?? []).map((c: any) => <button key={c.id} onClick={() => setClient(c)} className="block w-full rounded px-2 py-1 text-left hover:bg-tint">{c.firstName} {c.lastName} <span className="text-muted">{c.pets.map((p: any) => p.name).join(", ")}</span></button>)}
      </> : <>
        <p><span className="font-semibold">{client.firstName} {client.lastName}</span> <button className="text-muted underline" onClick={() => { setClient(null); setRes(null); }}>change</button></p>
        <Select value={serviceId} onChange={(e) => setServiceId(e.target.value)}><option value="">Service…</option>{(services.data?.services ?? []).filter((s: any) => s.careType === "grooming" && !s.isAddon).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        <Input placeholder="“mornings next week”, “Friday afternoon”" value={text} onChange={(e) => setText(e.target.value)} />
        <Button disabled={!serviceId} onClick={go}>Suggest times</Button>
      </>}
      <ErrorText error={error} />
      {res?.booked && <p className="text-success">Booked {res.booked}.</p>}
      {res && !res.booked && (res.suggestions.length ? res.suggestions.map((s: any) => (
        <div key={s.start} className="flex items-center justify-between rounded-lg border border-line px-3 py-2"><span><span className="font-semibold">{s.label}</span> · {s.staff}<span className="block text-xs text-muted">{s.why}</span></span><Button size="sm" onClick={() => book(s)}>Book</Button></div>
      )) : <p className="text-muted">No openings in that window.</p>)}
    </Card>
  );
}

function Gaps() {
  const { business } = useBusiness();
  const [date, setDate] = useState(() => addDaysIso(todayIn(business.timezone), 1));
  const g = useApi(`/businesses/${business.id}/ai/gaps?date=${date}`);
  return (
    <Card className="space-y-3 p-5 text-sm">
      <div className="flex items-center justify-between"><h2 className="font-semibold">Fill empty spots</h2><Input type="date" className="h-8 w-40" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      {(g.data?.gaps ?? []).length === 0 ? <p className="text-muted">No gaps of an hour or more.</p> : <p>{g.data.gaps.map((x: any) => `${x.staff} ${x.label}`).join(" · ")}</p>}
      {(g.data?.gaps ?? []).length > 0 && (g.data?.candidates ?? []).slice(0, 6).map((c: any) => (
        <div key={c.clientId} className="flex items-center justify-between rounded-lg border border-line px-3 py-2">
          <span><span className="font-semibold">{c.name}</span> <span className="text-muted">last groom {c.lastGroom}</span></span>
          <a className="text-sm underline" href={`/dashboard/${business.id}/inbox?client=${c.clientId}`} onClick={() => navigator.clipboard.writeText(c.suggestedText)}>Copy offer & open chat</a>
        </div>
      ))}
    </Card>
  );
}
