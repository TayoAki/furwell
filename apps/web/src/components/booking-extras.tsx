"use client";
import clsx from "clsx";
import { MessageCircle, Star, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Card, ErrorText, Field, Input, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

export function ReviewsList({ slug }: { slug: string }) {
  const [d, setD] = useState<any | null>(null);
  useEffect(() => { api("GET", `/public/businesses/${slug}/reviews`).then(setD).catch(() => {}); }, [slug]);
  if (!d?.count) return null;
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 font-semibold"><Star size={16} className="fill-ink" /> {d.avg?.toFixed(1)} · {d.count} review{d.count === 1 ? "" : "s"}</h2>
      {d.reviews.map((r: any) => (
        <Card key={r.id} className="space-y-1 p-4 text-sm">
          <p className="flex justify-between"><span className="flex">{[1, 2, 3, 4, 5].map((s) => <Star key={s} size={13} className={s <= r.rating ? "fill-ink text-ink" : "text-line-strong"} />)}</span><span className="text-muted">{r.name} · {new Date(r.createdAt).toLocaleDateString()}</span></p>
          {r.body && <p>{r.body}</p>}
          {r.reply && <p className="rounded-lg bg-tint p-2 text-xs"><span className="font-semibold">Owner:</span> {r.reply}</p>}
        </Card>
      ))}
    </section>
  );
}

/** "Ask a question" → a lead in the business's dashboard. */
export function AskForm({ slug, name }: { slug: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", email: "", phone: "", interest: "", website: "" });
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (sent) return <p className="text-center text-sm text-success">Thanks! {name} will get back to you.</p>;
  if (!open) return <button className="block w-full text-center text-sm underline" onClick={() => setOpen(true)}>Have a question? Ask {name}</button>;
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Phone or email"><Input value={f.phone || f.email} onChange={(e) => setF({ ...f, ...(e.target.value.includes("@") ? { email: e.target.value, phone: "" } : { phone: e.target.value, email: "" }) })} /></Field>
      </div>
      <input className="hidden" tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} aria-hidden />
      <Field label="Question"><Textarea value={f.interest} onChange={(e) => setF({ ...f, interest: e.target.value })} /></Field>
      <ErrorText error={error} />
      <Button disabled={!f.name || (!f.phone && !f.email)} onClick={async () => { try { await api("POST", `/public/businesses/${slug}/leads`, { name: f.name, interest: f.interest, ...(f.email ? { email: f.email } : {}), ...(f.phone ? { phone: f.phone } : {}), ...(f.website ? { website: f.website } : {}) }); setSent(true); } catch (e) { setError(errMsg(e)); } }}>Send</Button>
    </Card>
  );
}

/** Floating AI receptionist chat. */
export function ChatWidget({ slug, name }: { slug: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [cid, setCid] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<{ role: string; text: string }[]>([{ role: "assistant", text: `Hi! I'm ${name}'s assistant. I can answer questions and book you in.` }]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView(); }, [msgs, busy]);
  const send = async () => {
    const m = text.trim(); if (!m) return;
    setText(""); setMsgs((x) => [...x, { role: "user", text: m }]); setBusy(true);
    try { const r = await api("POST", `/public/businesses/${slug}/assistant`, { message: m, conversationId: cid }); setCid(r.conversationId); setMsgs((x) => [...x, { role: "assistant", text: r.reply }]); }
    catch (e) { setMsgs((x) => [...x, { role: "assistant", text: errMsg(e) }]); } finally { setBusy(false); }
  };
  return (
    <div className="fixed bottom-24 right-4 z-40">
      {open ? (
        <Card className="flex h-[440px] w-[340px] flex-col shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-3"><span className="font-semibold">Chat with {name}</span><button aria-label="Close chat" onClick={() => setOpen(false)}><X size={18} /></button></div>
          <div className="flex-1 space-y-2 overflow-y-auto p-3 text-sm">
            {msgs.map((m, i) => <div key={i} className={clsx("flex", m.role === "user" && "justify-end")}><p className={clsx("max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2", m.role === "user" ? "bg-ink text-white" : "bg-tint")}>{m.text}</p></div>)}
            {busy && <p className="text-muted">…</p>}
            <div ref={end} />
          </div>
          <div className="flex gap-2 border-t border-line p-3"><Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder="Ask anything" /><Button disabled={busy} onClick={send}>Send</Button></div>
        </Card>
      ) : (
        <button onClick={() => setOpen(true)} aria-label="Chat with us" className="grid size-14 place-items-center rounded-full bg-ink text-white shadow-lg"><MessageCircle /></button>
      )}
    </div>
  );
}
