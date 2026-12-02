"use client";
import { ArrowRight, Check } from "lucide-react";
import { useState } from "react";
import { api, errMsg } from "@/lib/api";
import { WEEKDAY_LONG } from "@/lib/format";
import { track } from "./analytics";

/** Hero ZIP check: served → straight into sign-up; not served → leave details so the business can follow up. */
export function ZipCheck({ slug, zones, what = "Yard service" }: { slug: string; zones: { name: string; weekdays: number[]; zips: string[] }[]; what?: string }) {
  const [zip, setZip] = useState("");
  const [res, setRes] = useState<{ served: boolean; weekdays: number[] } | null>(null);
  const [lead, setLead] = useState({ name: "", contact: "", sent: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { const r = await api("GET", `/public/businesses/${slug}/coverage?zip=${encodeURIComponent(zip.trim())}`); setRes(r); track(slug, { type: r.served ? "zip_served" : "zip_unserved" }); } catch (x) { setError(errMsg(x)); } finally { setBusy(false); }
  };
  const days = res?.weekdays.length ? res.weekdays.map((w) => WEEKDAY_LONG[w]).join(" and ") : null;
  return (
    <div className="mt-8 max-w-lg">
      <form onSubmit={check} className="flex gap-2 rounded-full border border-line bg-white p-1.5 shadow-sm focus-within:border-ink">
        <label htmlFor="zip" className="sr-only">Your ZIP code</label>
        <input id="zip" inputMode="numeric" autoComplete="postal-code" maxLength={10} value={zip} onChange={(e) => { setZip(e.target.value); setRes(null); }} placeholder="Your ZIP code" className="min-w-0 flex-1 bg-transparent px-4 text-lg outline-none placeholder:text-muted" />
        <button disabled={busy || zip.trim().length < 5} className="inline-flex h-12 items-center gap-2 rounded-full bg-[var(--brand)] px-6 font-semibold text-white disabled:opacity-50">{busy ? "Checking…" : "Check"}</button>
      </form>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      {res?.served && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-[color-mix(in_srgb,var(--brand)_10%,white)] p-4">
          <p className="flex flex-1 items-center gap-2 font-semibold"><Check size={18} className="text-[var(--brand)]" /> We come to {zip.trim()}{days ? ` on ${days}` : ""}.</p>
          <a href={`/s/${slug}/start?zip=${encodeURIComponent(zip.trim())}`} className="inline-flex h-11 items-center gap-2 rounded-full bg-[var(--brand)] px-5 font-semibold text-white">Start service <ArrowRight size={16} /></a>
        </div>
      )}
      {res && !res.served && (
        lead.sent ? <p className="mt-4 rounded-2xl bg-canvas p-4">Thanks! We&apos;ll let you know as soon as we come to {zip.trim()}.</p> : (
          <form className="mt-4 space-y-3 rounded-2xl bg-canvas p-4" onSubmit={async (e) => {
            e.preventDefault(); setError(null);
            const email = lead.contact.includes("@") ? lead.contact.trim() : undefined;
            try { await api("POST", `/public/businesses/${slug}/leads`, { name: lead.name.trim(), ...(email ? { email } : { phone: lead.contact.trim() }), interest: `${what} in ${zip.trim()} (outside current area)` }); setLead({ ...lead, sent: true }); track(slug, { type: "lead" }); } catch (x) { setError(errMsg(x)); }
          }}>
            <p className="font-semibold">We&apos;re not in {zip.trim()} yet.{zones.length ? ` We cover ${zones.map((z) => z.name).join(", ")}.` : ""} Want us to tell you when we are?</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input aria-label="Your name" required value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} placeholder="Name" className="h-11 flex-1 rounded-xl border border-line bg-white px-3 outline-none focus:border-ink" />
              <input aria-label="Email or phone" required value={lead.contact} onChange={(e) => setLead({ ...lead, contact: e.target.value })} placeholder="Email or phone" className="h-11 flex-1 rounded-xl border border-line bg-white px-3 outline-none focus:border-ink" />
              <button className="h-11 rounded-xl bg-ink px-4 font-semibold text-white">Notify me</button>
            </div>
          </form>
        )
      )}
    </div>
  );
}
