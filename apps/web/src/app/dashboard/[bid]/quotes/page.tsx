"use client";
import { quoteTotals } from "@furwell/core";
import { Copy, Send, Sparkles } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { ClientPicker, hm, LineEditor, toMin } from "@/components/phone-booking";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { longDate, money } from "@/lib/format";

const TONE: Record<string, "neutral" | "success" | "warning" | "danger" | "dark"> = { draft: "neutral", sent: "dark", viewed: "warning", accepted: "success", declined: "danger", expired: "danger" };
const LABEL: Record<string, string> = { eventType: "Event", colors: "Colors", size: "Size", budget: "Budget", guests: "Guests", venue: "Venue" };

function Quotes() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const params = useSearchParams();
  const [status, setStatus] = useState("");
  const list = useApi(`${b}/quotes${status ? `?status=${status}` : ""}`);
  const [openId, setOpenId] = useState<string | null>(params.get("id"));
  const [creating, setCreating] = useState(false);
  const rows: any[] = list.data?.quotes ?? [];
  return (
    <>
      <PageHeader title="Quotes" sub="Requests from your website land here as drafts. Build options, send, and the customer books by picking one." actions={<Button size="sm" onClick={() => setCreating(true)}>New quote</Button>} />
      <div className="mb-4 flex flex-wrap gap-2">
        {["", "draft", "sent", "viewed", "accepted", "declined", "expired"].map((s) => <button key={s} onClick={() => setStatus(s)} className={`h-8 rounded-full px-3 text-sm capitalize ${status === s ? "bg-ink text-white" : "border border-line bg-white"}`}>{s || "All"}</button>)}
      </div>
      <ErrorText error={list.error} />
      {list.data && !rows.length && <Empty>No quotes yet. Requests from your website&apos;s quote form show up here.</Empty>}
      <Card className="divide-y divide-line text-sm">
        {rows.map((q) => (
          <button key={q.id} onClick={() => setOpenId(q.id)} className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left hover:bg-tint">
            <span className="min-w-0"><span className="font-semibold">#{q.number} · {q.client}</span>{q.aiDrafted && <Sparkles size={12} className="ml-1 inline text-muted" />}
              <span className="block truncate text-muted">{q.title || "Untitled"}{q.eventDate ? ` · ${longDate(q.eventDate)}` : ""}{q.photos ? ` · ${q.photos} photo${q.photos > 1 ? "s" : ""}` : ""}</span></span>
            <span className="flex shrink-0 items-center gap-3 text-muted">{q.from != null ? `${q.options > 1 ? "from " : ""}${money(q.from)}` : "No options"}<Badge tone={TONE[q.status]}>{q.status}</Badge></span>
          </button>
        ))}
      </Card>
      {openId && <QuoteEditor id={openId} onClose={() => { setOpenId(null); list.reload(); }} />}
      <NewQuote open={creating} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); list.reload(); setOpenId(id); }} />
    </>
  );
}

function NewQuote({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { business } = useBusiness();
  const [client, setClient] = useState<any | null>(null);
  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open={open} onClose={onClose} title="New quote">
      <div className="space-y-4 text-sm">
        <ClientPicker value={client} onChange={setClient} />
        <Field label="What's it for?"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Birthday garland" /></Field>
        <Field label="Event date"><Input type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} /></Field>
        <ErrorText error={error} />
        <Button className="w-full" disabled={!client} onClick={async () => { try { onCreated((await api("POST", `/businesses/${business.id}/quotes`, { clientId: client.id, title, eventDate: eventDate || null })).quote.id); setClient(null); setTitle(""); } catch (e) { setError(errMsg(e)); } }}>Create quote</Button>
      </div>
    </Modal>
  );
}

type Opt = { name: string; description: string; lines: { name: string; quantity: number; unitPrice: number; serviceId?: string | null }[] };

function QuoteEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const one = useApi(`${b}/quotes/${id}`);
  const services = useApi(`${b}/services`);
  const catalog = useMemo(() => (services.data?.services ?? []).filter((s: any) => (s.careType === "event" || s.careType === "rental") && s.active), [services.data]);
  const [f, setF] = useState<any | null>(null);
  const [opts, setOpts] = useState<Opt[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = one.data?.quote;
  useEffect(() => {
    if (!q) return;
    setF({ title: q.title, eventDate: q.eventDate ?? "", venue: q.venue, venueAddress: q.venueAddress ?? "", installFrom: hm(q.installFromMin), readyBy: hm(q.readyByMin), takedown: q.takedown, takedownDate: q.takedownDate ?? "", takedownFrom: hm(q.takedownFromMin), discount: q.discount, taxPct: q.taxPct, depositPct: q.depositPct, validUntil: q.validUntil ?? "", message: q.message });
    setOpts(q.options.map((o: any) => ({ name: o.name, description: o.description, lines: o.lines })));
  }, [q]);
  if (!q || !f) return <Modal open onClose={onClose} title="Quote" wide><p className="text-muted">Loading…</p></Modal>;
  const locked = q.status === "accepted";
  const save = async () => {
    await api("PATCH", `${b}/quotes/${id}`, {
      title: f.title, eventDate: f.eventDate || null, venue: f.venue, venueAddress: f.venueAddress || null, installFromMin: toMin(f.installFrom), readyByMin: toMin(f.readyBy),
      takedown: f.takedown, takedownDate: f.takedown ? (f.takedownDate || f.eventDate || null) : null, takedownFromMin: f.takedown ? toMin(f.takedownFrom) : null,
      discount: f.discount, taxPct: f.taxPct, depositPct: f.depositPct, validUntil: f.validUntil || null, message: f.message,
    });
    await api("PUT", `${b}/quotes/${id}/options`, { options: opts.map((o) => ({ ...o, lines: o.lines.filter((l) => l.name.trim()) })) });
  };
  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key); setError(null); setMsg(null);
    try { await fn(); await one.reload(); setMsg(ok); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  const details = Object.entries(q.details ?? {}).filter(([, v]) => (Array.isArray(v) ? v.length : v));
  return (
    <Modal open onClose={onClose} title={`Quote #${q.number} · ${q.client ? `${q.client.firstName} ${q.client.lastName}` : ""}`} wide>
      <div className="space-y-6 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[q.status]}>{q.status}</Badge>
          {q.viewedAt && <span className="text-muted">Opened {new Date(q.viewedAt).toLocaleString()}</span>}
          {q.status !== "draft" && <button className="ml-auto inline-flex items-center gap-1 underline" onClick={() => navigator.clipboard.writeText(q.link)}><Copy size={13} /> Copy link</button>}
        </div>

        {(details.length > 0 || q.photos.length > 0 || q.message) && (
          <Card className="space-y-3 bg-tint p-4">
            <p className="font-semibold">What they asked for</p>
            {details.length > 0 && <p className="text-muted">{details.map(([k, v]) => `${LABEL[k] ?? k}: ${Array.isArray(v) ? v.join(", ") : v}`).join(" · ")}</p>}
            {q.message && <p>&ldquo;{q.message}&rdquo;</p>}
            {q.photos.length > 0 && <div className="flex flex-wrap gap-2">{q.photos.map((p: string) => <a key={p} href={p} target="_blank" rel="noreferrer"><img src={p} alt="Inspiration" className="size-24 rounded-lg object-cover" /></a>)}</div>}
          </Card>
        )}

        <fieldset disabled={locked} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Title"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
            <Field label="Event date"><Input type="date" value={f.eventDate} onChange={(e) => setF({ ...f, eventDate: e.target.value })} /></Field>
            <Field label="Venue name"><Input value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} /></Field>
            <div className="sm:col-span-3"><Field label="Venue address"><Input value={f.venueAddress} onChange={(e) => setF({ ...f, venueAddress: e.target.value })} /></Field></div>
            <Field label="Install from"><Input type="time" value={f.installFrom} onChange={(e) => setF({ ...f, installFrom: e.target.value })} /></Field>
            <Field label="Ready by"><Input type="time" value={f.readyBy} onChange={(e) => setF({ ...f, readyBy: e.target.value })} /></Field>
            <label className="flex items-end gap-2 pb-2"><input type="checkbox" checked={f.takedown} onChange={(e) => setF({ ...f, takedown: e.target.checked })} /> Takedown visit</label>
            {f.takedown && <><Field label="Takedown day"><Input type="date" value={f.takedownDate || f.eventDate} onChange={(e) => setF({ ...f, takedownDate: e.target.value })} /></Field><Field label="Takedown from"><Input type="time" value={f.takedownFrom} onChange={(e) => setF({ ...f, takedownFrom: e.target.value })} /></Field></>}
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between"><p className="font-semibold">Options ({opts.length}/3)</p>
              <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => act("ai", async () => { await save(); await api("POST", `${b}/quotes/${id}/ai-draft`, {}); }, "Drafted from your catalog. Check it before sending.")}><Sparkles size={14} /> {busy === "ai" ? "Drafting…" : "Draft with AI"}</Button>
            </div>
            {opts.map((o, i) => {
              const t = quoteTotals(o.lines, { discount: f.discount, taxPct: f.taxPct, depositPct: f.depositPct });
              return (
                <Card key={i} className="space-y-3 p-4">
                  <div className="flex gap-2"><Input value={o.name} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="Option name" />
                    <Button size="sm" variant="secondary" onClick={() => setOpts(opts.filter((_, j) => j !== i))}>Remove</Button></div>
                  <Textarea value={o.description} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} placeholder="What's included, what you assumed" />
                  <LineEditor lines={o.lines} onChange={(lines) => setOpts(opts.map((x, j) => (j === i ? { ...x, lines } : x)))} catalog={catalog} />
                  <p className="text-right text-muted">{t.discount ? `${money(t.subtotal)} − ${money(t.discount)} · ` : ""}{t.tax ? `+ ${money(t.tax)} tax · ` : ""}<b className="text-ink">{money(t.total)}</b> · {money(t.deposit)} deposit</p>
                </Card>
              );
            })}
            {opts.length < 3 && <Button size="sm" variant="secondary" onClick={() => setOpts([...opts, { name: opts.length === 0 ? "Option 1" : `Option ${opts.length + 1}`, description: "", lines: [] }])}>+ Add option</Button>}
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Discount $"><Input inputMode="decimal" value={(f.discount / 100).toString()} onChange={(e) => setF({ ...f, discount: Math.round(Number(e.target.value || 0) * 100) })} /></Field>
            <Field label="Tax %"><Input type="number" min={0} step="0.01" value={f.taxPct} onChange={(e) => setF({ ...f, taxPct: Number(e.target.value) })} /></Field>
            <Field label="Deposit %"><Input type="number" min={0} max={100} value={f.depositPct} onChange={(e) => setF({ ...f, depositPct: Number(e.target.value) })} /></Field>
            <Field label="Valid until"><Input type="date" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></Field>
          </div>
        </fieldset>

        {locked && <p className="rounded-xl bg-tint p-3">Accepted{q.acceptedAt ? ` ${new Date(q.acceptedAt).toLocaleDateString()}` : ""}. It&apos;s on the calendar and in Jobs; change the booking there.</p>}
        <ErrorText error={error} />
        {msg && <p className="text-success">{msg}</p>}
        {!locked && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!!busy} onClick={() => act("save", save, "Saved.")}>{busy === "save" ? "Saving…" : "Save draft"}</Button>
            <Button disabled={!!busy || !opts.some((o) => o.lines.length) || !f.eventDate} onClick={() => act("send", async () => { await save(); await api("POST", `${b}/quotes/${id}/send`, {}); }, "Sent by text and email.")}><Send size={14} /> {q.status === "draft" ? "Send quote" : "Save and resend"}</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function QuotesPage() {
  return <Suspense><Quotes /></Suspense>;
}
