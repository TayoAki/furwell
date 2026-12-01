"use client";
import { PlanGate } from "@/components/plan-gate";
import clsx from "clsx";
import { ArrowUp, Check, MessageSquarePlus, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, Empty, ErrorText, PageHeader, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

type Msg = { role: "user" | "assistant"; text: string; tools?: string[] };
type Action = { id: string; tool: string; summary: string; status: string; risk: string; source: string; input: Record<string, unknown>; error?: string | null; createdAt: string; requestedBy?: string | null; threadId?: string | null };

const STARTERS = [
  "What does today look like?",
  "Fill the gaps in tomorrow's schedule",
  "Who's overdue for a groom?",
  "How did we do last week compared to the week before?",
  "Make a 15% promo for our slowest weekday",
  "Any unread texts I should answer?",
];
const TOOL_LABEL = (t: string) => t.replace(/^(GMAIL|GOOGLECALENDAR|INSTAGRAM|FACEBOOK|OUTLOOK|MAILCHIMP|SLACK|GOOGLEDRIVE|GOOGLE_BUSINESS_PROFILE)_/, (m) => `${m.slice(0, -1).toLowerCase().replace("googlecalendar", "calendar").replace("google_business_profile", "google")}: `).replace(/_/g, " ").toLowerCase();
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const tone = (s: string) => (s === "done" ? "success" : s === "pending" ? "warning" : s === "failed" || s === "rejected" ? "danger" : "neutral") as "success";

export default function AssistantPage() {
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const status = useApi(`${b}/assistant/status`);
  const [tab, setTab] = useState<"chat" | "approvals" | "activity" | "autopilot">("chat");
  const mgr = can("manage");
  const pending = status.data?.pendingApprovals ?? 0;
  return (
    <>
      <PageHeader title="Assistant" sub="Ask it anything about your business, or have it do the work: book, reschedule, fill gaps, answer texts, post, report." />
      {status.data && !status.data.available && <p className="mb-4 rounded-lg bg-warning-tint p-3 text-sm">The assistant isn't switched on yet. Add ANTHROPIC_API_KEY to the API service on Railway.</p>}
      <div className="mb-4 flex gap-1 border-b border-line text-sm">
        {(["chat", ...(mgr ? ["approvals", "activity", "autopilot"] : [])] as const).map((k) => (
          <button key={k} onClick={() => setTab(k as typeof tab)} className={clsx("-mb-px border-b-2 px-3 py-2 font-medium capitalize", tab === k ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink")}>
            {k}{k === "approvals" && pending > 0 && <span className="ml-1.5 rounded-full bg-warning px-1.5 text-xs text-white">{pending}</span>}
          </button>
        ))}
      </div>
      {tab === "chat" && <Chat b={b} canApprove={!!status.data?.canApprove} onChange={status.reload} apps={status.data?.connectedApps ?? []} autonomy={status.data?.autonomy} />}
      {tab === "approvals" && <Approvals b={b} onChange={status.reload} />}
      {tab === "activity" && <Activity b={b} />}
      {tab === "autopilot" && <Autopilot b={b} onChange={status.reload} />}
    </>
  );
}

function Chat({ b, canApprove, onChange, apps, autonomy }: { b: string; canApprove: boolean; onChange: () => void; apps: string[]; autonomy?: string }) {
  const threads = useApi(`${b}/assistant/threads`);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs, busy]);

  const open = async (id: string | null) => {
    setThreadId(id); setError(null);
    if (!id) { setMsgs([]); setActions([]); return; }
    try { const r = await api("GET", `${b}/assistant/threads/${id}`); setMsgs(r.messages); setActions(r.actions); } catch (e) { setError(errMsg(e)); }
  };
  const send = async (m: string) => {
    if (!m.trim() || busy) return;
    setText(""); setError(null); setBusy(true);
    setMsgs((x) => [...x, { role: "user", text: m }]);
    try {
      const r = await api("POST", `${b}/assistant/chat`, { message: m, threadId });
      setThreadId(r.threadId);
      const full = await api("GET", `${b}/assistant/threads/${r.threadId}`);
      setMsgs(full.messages); setActions(full.actions);
      threads.reload(); onChange();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  const decide = async (a: Action, approve: boolean) => {
    try { await api("POST", `${b}/assistant/actions/${a.id}/decide`, { approve }); await open(threadId); onChange(); } catch (e) { setError(errMsg(e)); }
  };
  const waiting = actions.filter((a) => a.status === "pending");

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
      <Card className="hidden h-[calc(100vh-240px)] flex-col overflow-hidden lg:flex">
        <button onClick={() => open(null)} className="flex items-center gap-2 border-b border-line px-3 py-3 text-sm font-medium hover:bg-tint"><MessageSquarePlus size={16} /> New chat</button>
        <div className="flex-1 overflow-y-auto p-1">
          {(threads.data?.threads ?? []).map((t: any) => (
            <div key={t.id} className={clsx("group flex items-center rounded-lg", t.id === threadId ? "bg-tint" : "hover:bg-tint")}>
              <button onClick={() => open(t.id)} className="min-w-0 flex-1 px-2 py-2 text-left text-sm">
                <span className="block truncate">{t.kind === "autopilot" && "⚡ "}{t.title || "Untitled"}</span>
                <span className="text-xs text-muted">{when(t.updatedAt)}</span>
              </button>
              <button aria-label="Delete conversation" onClick={async () => { await api("DELETE", `${b}/assistant/threads/${t.id}`); if (t.id === threadId) open(null); threads.reload(); }} className="hidden p-2 text-muted hover:text-danger group-hover:block"><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      </Card>

      <Card className="flex h-[calc(100vh-240px)] min-h-[480px] flex-col overflow-hidden">
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {!msgs.length && (
            <div className="mx-auto max-w-lg py-10 text-center">
              <Sparkles className="mx-auto text-muted" />
              <p className="mt-3 font-display text-xl font-semibold">How can I help run the business today?</p>
              <p className="mt-1 text-sm text-muted">{autonomy === "auto" ? "I'll make changes directly." : autonomy === "act" ? "Routine changes happen right away; messages, money and cancellations wait for approval." : "I'll propose changes; you approve them."}{apps.length ? ` Connected: ${apps.join(", ")}.` : ""}</p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">{STARTERS.map((s) => <button key={s} onClick={() => send(s)} className="rounded-full border border-line px-3 py-1.5 text-sm hover:bg-tint">{s}</button>)}</div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={clsx("flex", m.role === "user" ? "justify-end" : "justify-start")}>
              <div className={clsx("max-w-[85%] space-y-1.5 rounded-2xl px-4 py-2.5 text-sm", m.role === "user" ? "bg-ink text-white" : "bg-tint")}>
                {m.tools && m.tools.length > 0 && <p className="text-xs text-muted">Used {[...new Set(m.tools)].map(TOOL_LABEL).join(" · ")}</p>}
                {m.text && <p className="whitespace-pre-wrap">{m.text}</p>}
              </div>
            </div>
          ))}
          {busy && <div className="flex"><div className="rounded-2xl bg-tint px-4 py-2.5 text-sm text-muted">Working…</div></div>}
          {waiting.length > 0 && (
            <div className="space-y-2">
              {waiting.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/30 bg-warning-tint p-3 text-sm">
                  <div className="min-w-0 flex-1"><p className="font-medium">{a.summary}</p><p className="text-xs text-muted">Waiting for approval · {a.risk === "sensitive" ? "client-facing or money" : "change"}</p></div>
                  {canApprove ? (<><Button size="sm" onClick={() => decide(a, true)}><Check size={14} /> Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(a, false)}><X size={14} /> Reject</Button></>) : <Badge tone="warning">Needs a manager</Badge>}
                </div>
              ))}
            </div>
          )}
          <div ref={end} />
        </div>
        <ErrorText error={error} />
        <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex items-end gap-2 border-t border-line p-3">
          <Textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} placeholder="Ask or tell the assistant… e.g. “Move Biscuit to Friday at 2 and text the owner”" className="h-11 max-h-40 min-h-11 resize-none" aria-label="Message the assistant" />
          <Button type="submit" disabled={busy || !text.trim()} aria-label="Send"><ArrowUp size={16} /></Button>
        </form>
      </Card>
    </div>
  );
}

function ActionDetails({ a }: { a: Action }) {
  return (
    <details className="text-xs text-muted">
      <summary className="cursor-pointer">Details</summary>
      <pre className="mt-1 max-h-48 overflow-auto rounded bg-tint p-2">{a.tool}{"\n"}{JSON.stringify(a.input, null, 2)}</pre>
      {a.error && <p className="mt-1 text-danger">{a.error}</p>}
    </details>
  );
}

function Approvals({ b, onChange }: { b: string; onChange: () => void }) {
  const list = useApi(`${b}/assistant/actions?status=pending`);
  const [error, setError] = useState<string | null>(null);
  const rows: Action[] = list.data?.actions ?? [];
  const decide = async (ids: string[], approve: boolean) => {
    setError(null);
    try { await api("POST", `${b}/assistant/actions/decide-all`, { ids, approve }); list.reload(); onChange(); } catch (e) { setError(errMsg(e)); }
  };
  if (list.data && !rows.length) return <Empty>Nothing waiting. Changes the assistant proposes show up here for you to approve.</Empty>;
  return (
    <div className="space-y-3">
      <ErrorText error={error} />
      {rows.length > 1 && <div className="flex justify-end gap-2"><Button size="sm" onClick={() => decide(rows.map((r) => r.id), true)}>Approve all {rows.length}</Button><Button size="sm" variant="secondary" onClick={() => decide(rows.map((r) => r.id), false)}>Reject all</Button></div>}
      {rows.map((a) => (
        <Card key={a.id} className="flex flex-wrap items-start gap-3 p-4 text-sm">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium">{a.summary}</p>
            <p className="text-xs text-muted">{a.source === "autopilot" ? "Autopilot" : `Asked by ${a.requestedBy ?? "someone"}`} · {when(a.createdAt)} · {a.risk === "sensitive" ? "client-facing or money" : "change"}</p>
            <ActionDetails a={a} />
          </div>
          <Button size="sm" onClick={() => decide([a.id], true)}><Check size={14} /> Approve</Button>
          <Button size="sm" variant="secondary" onClick={() => decide([a.id], false)}><X size={14} /> Reject</Button>
        </Card>
      ))}
    </div>
  );
}

function Activity({ b }: { b: string }) {
  const list = useApi(`${b}/assistant/actions?status=all&limit=200`);
  const rows: Action[] = list.data?.actions ?? [];
  if (list.data && !rows.length) return <Empty>Everything the assistant does (and anything Claude or ChatGPT does through your MCP token) is logged here.</Empty>;
  return (
    <Card className="divide-y divide-line">
      {rows.map((a) => (
        <div key={a.id} className="flex flex-wrap items-start gap-3 p-3 text-sm">
          <Badge tone={tone(a.status)}>{a.status}</Badge>
          <div className="min-w-0 flex-1">
            <p>{a.summary}</p>
            <p className="text-xs text-muted">{when(a.createdAt)} · {a.source === "mcp" ? "via MCP" : a.source} · {a.requestedBy ?? ""}</p>
            <ActionDetails a={a} />
          </div>
        </div>
      ))}
    </Card>
  );
}

const MODES = [
  { k: "suggest", t: "Suggest", d: "Reads anything; every change waits for your approval. Best to start." },
  { k: "act", t: "Act on routine work", d: "Books, reschedules, updates statuses, routes and shifts on its own. Texts to clients, cancellations, promos, gift cards, public posts and time-off decisions wait for you." },
  { k: "auto", t: "Full autopilot", d: "Does everything without asking. Every action is still logged in Activity." },
] as const;
const JOBS = [
  { k: "morningPlan", t: "Morning plan", d: "7–11am: optimizes routes, fills gaps from the waitlist and clients due, checks care and vaccines, emails you a brief." },
  { k: "inboxTriage", t: "Inbox", d: "Hourly 8am–8pm: answers clear client texts (and booking emails if Gmail is connected), books clear requests." },
  { k: "reviewReplies", t: "Review replies", d: "Daily: replies to new reviews, and Google reviews if Business Profile is connected." },
  { k: "weeklyReport", t: "Weekly report", d: "Monday morning: revenue, rebooking, no-shows and three things to do this week." },
] as const;

function Autopilot({ b, onChange }: { b: string; onChange: () => void }) {
  const { business, reload } = useBusiness();
  const s = business.settings;
  const [mode, setMode] = useState<string>(s.aiAutonomy ?? "suggest");
  const [jobs, setJobs] = useState<Record<string, boolean>>(s.autopilot ?? { morningPlan: false, inboxTriage: false, reviewReplies: false, weeklyReport: false });
  const [notes, setNotes] = useState<string>(s.aiInstructions ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try { await api("PATCH", b, { settings: { aiAutonomy: mode, autopilot: jobs, aiInstructions: notes } }); await reload(); onChange(); setMsg("Saved."); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <PlanGate feature="autopilot" what="Autopilot" className="lg:col-span-2" />
      <Card className="space-y-4 p-5 text-sm">
        <h2 className="font-semibold">How much can it do on its own?</h2>
        {MODES.map((m) => (
          <label key={m.k} className={clsx("flex cursor-pointer gap-3 rounded-lg border p-3", mode === m.k ? "border-ink" : "border-line")}>
            <input type="radio" name="mode" checked={mode === m.k} onChange={() => setMode(m.k)} className="mt-1" />
            <span><span className="font-medium">{m.t}</span><span className="block text-muted">{m.d}</span></span>
          </label>
        ))}
        <label className="block space-y-1"><span className="font-medium">House rules for the assistant</span>
          <Textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Never book Sam on Saturdays. Doodles always get 2 hours. Sign texts with — Kate. Don't offer discounts over 20%." />
          <span className="text-xs text-muted">Also used by the AI receptionist.</span>
        </label>
      </Card>
      <Card className="space-y-4 p-5 text-sm">
        <h2 className="font-semibold">Autopilot jobs</h2>
        {JOBS.map((j) => (
          <div key={j.k} className="flex items-start gap-3">
            <input type="checkbox" aria-label={j.t} checked={!!jobs[j.k]} onChange={(e) => setJobs({ ...jobs, [j.k]: e.target.checked })} className="mt-1" />
            <div className="flex-1"><p className="font-medium">{j.t}</p><p className="text-muted">{j.d}</p></div>
            <Button size="sm" variant="secondary" disabled={!!running} onClick={async () => {
              setRunning(j.k); setError(null);
              try { const r = await api("POST", `${b}/assistant/autopilot/run`, { job: j.k }); setMsg(`${j.t}: ${r.reply.slice(0, 300)}${r.reply.length > 300 ? "…" : ""}`); onChange(); } catch (e) { setError(errMsg(e)); } finally { setRunning(null); }
            }}>{running === j.k ? "Running…" : "Run now"}</Button>
          </div>
        ))}
        <p className="text-xs text-muted">Autopilot follows the autonomy level on the left: in Suggest mode its changes land in Approvals and you get a push notification.</p>
      </Card>
      <div className="flex items-center gap-3 lg:col-span-2"><Button onClick={save}>Save</Button>{msg && <p className="text-sm text-muted">{msg}</p>}<ErrorText error={error} /></div>
    </div>
  );
}
