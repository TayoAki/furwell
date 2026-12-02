"use client";
import clsx from "clsx";
import { Bell, Check } from "lucide-react";
import { useState } from "react";
import { Button, Input } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

/** "Text me when orders open": joins the bakery's drop alert list. */
export function Alerts({ slug, compact }: { slug: string; compact?: boolean }) {
  const [f, setF] = useState({ name: "", phone: "" });
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (ok) return <p className="flex items-center gap-2 text-sm font-semibold text-success"><Check size={16} /> You&apos;re on the list. We&apos;ll text you when orders open.</p>;
  return (
    <form onSubmit={async (e) => { e.preventDefault(); try { await api("POST", `/public/businesses/${slug}/alerts`, f); setOk(true); } catch (x) { setErr(errMsg(x)); } }} className={clsx("flex flex-wrap items-end gap-2", compact && "rounded-2xl bg-white p-3")}>
      <span className="flex items-center gap-2 text-sm font-semibold"><Bell size={15} /> Get a text when orders open</span>
      <Input aria-label="Your name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Name" className="w-32" />
      <Input aria-label="Mobile number" required type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="Mobile" className="w-40" />
      <Button size="sm" type="submit">Text me</Button>
      {err && <span className="text-sm text-danger">{err}</span>}
      <span className="w-full text-xs text-muted">Msg &amp; data rates may apply. Reply STOP to opt out.</span>
    </form>
  );
}

