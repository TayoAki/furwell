"use client";
import clsx from "clsx";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, Empty, ErrorText, PageHeader, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

const SOURCE: Record<string, string> = { reminders: "Reminder", reviews: "Review request", rebook: "Rebook nudge", vaccines: "Vaccine alert", field: "On my way / visit update", report_card: "Report card", invoice: "Invoice", ai: "AI receptionist", inbound: "" };

function Inbox() {
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const params = useSearchParams();
  const [open, setOpen] = useState<string | null>(params.get("client"));
  const list = useApi(`${b}/inbox`);
  const thread = useApi(open ? `${b}/clients/${open}/messages` : null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView(); if (thread.data) list.reload(); }, [thread.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(() => { list.reload(); if (open) thread.reload(); }, 15000); return () => clearInterval(t); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    setError(null);
    try { await api("POST", `${b}/clients/${open}/messages`, { body: text }); setText(""); thread.reload(); list.reload(); } catch (e) { setError(errMsg(e)); }
  };
  const convos: any[] = list.data?.conversations ?? [];
  const t = thread.data;
  return (
    <>
      <PageHeader title="Inbox" sub="Texts and emails with clients. Replies to your Furwell number land here." />
      <div className="grid h-[calc(100vh-180px)] min-h-[480px] gap-4 md:grid-cols-[320px_1fr]">
        <Card className="overflow-y-auto">
          {convos.length === 0 && <p className="p-4 text-sm text-muted">No messages yet.</p>}
          {convos.map((c) => (
            <button key={c.clientId} onClick={() => setOpen(c.clientId)} className={clsx("block w-full border-b border-line px-4 py-3 text-left text-sm hover:bg-tint", open === c.clientId && "bg-tint")}>
              <span className="flex justify-between"><span className={clsx(c.unread ? "font-bold" : "font-semibold")}>{c.name}</span>{c.unread > 0 && <span className="rounded-full bg-ink px-2 text-xs text-white">{c.unread}</span>}</span>
              <span className="block truncate text-muted">{c.direction === "out" ? "You: " : ""}{c.last}</span>
            </button>
          ))}
        </Card>
        <Card className="flex min-h-0 flex-col">
          {!open ? <Empty>Pick a conversation.</Empty> : !t ? <p className="p-4 text-muted">Loading…</p> : (
            <>
              <div className="flex items-center justify-between border-b border-line px-4 py-3 text-sm">
                <Link href={`/dashboard/${business.id}/clients/${t.client.id}`} className="font-semibold underline">{t.client.name}</Link>
                <span className="text-muted">{t.client.phone ?? t.client.email}{t.client.smsOptOut ? " · opted out of texts" : ""}</span>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto p-4 text-sm">
                {t.messages.map((m: any) => (
                  <div key={m.id} className={clsx("flex", m.direction === "out" ? "justify-end" : "justify-start")}>
                    <div className={clsx("max-w-[75%] rounded-2xl px-3 py-2", m.direction === "out" ? "bg-ink text-white" : "bg-tint")}>
                      <p className="whitespace-pre-wrap">{m.body}</p>
                      <p className={clsx("mt-1 text-[11px]", m.direction === "out" ? "text-white/60" : "text-muted")}>
                        {new Date(m.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {m.channel}{SOURCE[m.source] ? ` · ${SOURCE[m.source]}` : m.source.startsWith("campaign") ? " · Campaign" : ""}{m.status === "logged" ? " · not sent (no SMS/email provider)" : m.status === "failed" ? " · failed" : ""}
                      </p>
                    </div>
                  </div>
                ))}
                <div ref={end} />
              </div>
              {can("front") && (
                <div className="border-t border-line p-3">
                  <ErrorText error={error} />
                  <div className="flex gap-2"><Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) send(); }} /><Button disabled={!text.trim()} onClick={send}>Send</Button></div>
                </div>
              )}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
export default function Page() { return <Suspense><Inbox /></Suspense>; }
