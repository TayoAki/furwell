"use client";
import { industryOf } from "@furwell/core";
import clsx from "clsx";
import { Check, ImagePlus, X } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, errMsg, uploadImage } from "@/lib/api";

/** Request a quote: date, colors, size, budget and up to 5 inspiration photos. No account needed. */
export default function RequestQuote() {
  const { slug } = useParams<{ slug: string }>();
  const [d, setD] = useState<any | null>(null);
  const [f, setF] = useState({ name: "", email: "", phone: "", eventType: "", eventDate: "", venue: "", venueAddress: "", size: "", budget: "", guests: "", message: "" });
  const [colors, setColors] = useState<string[]>([]);
  const [color, setColor] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(0);
  const [day, setDay] = useState<{ open: boolean; reason?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api("GET", `/public/sites/${slug}`).then(setD).catch((e) => setError(errMsg(e))); }, [slug]);
  useEffect(() => {
    setDay(null);
    if (!f.eventDate) return;
    api("GET", `/public/businesses/${slug}/event-days?from=${f.eventDate}&days=1`).then((r) => setDay(r.days[0])).catch(() => null);
  }, [slug, f.eventDate]);
  if (!d) return <main className="grid min-h-dvh place-items-center p-6 text-muted">{error ?? "Loading…"}</main>;
  const b = d.business;
  const ev = industryOf(b.industry).event ?? industryOf("balloons").event!;
  const cake = b.industry === "baking";
  const brand = { "--brand": d.site.brandColor } as React.CSSProperties;
  const input = "h-12 w-full rounded-xl border border-line bg-white px-4 text-base outline-none placeholder:text-muted focus:border-ink";
  const chip = (on: boolean) => clsx("h-10 rounded-full border px-4 text-sm", on ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-line bg-white");
  const addColor = () => { const c = color.trim(); if (c && !colors.includes(c) && colors.length < 8) setColors([...colors, c]); setColor(""); };
  const upload = async (files: FileList | null) => {
    if (!files) return;
    const list = [...files].slice(0, 5 - photos.length);
    setUploading((n) => n + list.length); setError(null);
    for (const file of list) {
      try { const url = await uploadImage(`/public/businesses/${slug}/uploads`, file, "inspo_photo"); setPhotos((p) => [...p, url]); }
      catch (e) { setError(errMsg(e)); }
      finally { setUploading((n) => n - 1); }
    }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api("POST", `/public/businesses/${slug}/inquiries`, { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== "")), colors, photos });
      setDone(true);
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };
  const reason: Record<string, string> = { full: "That date is already fully booked, but send your request anyway and we'll see what we can do.", blackout: "We're closed that day.", too_soon: "That's very soon. Send your request and we'll let you know if we can fit it in.", past: "That date has passed." };

  if (done) return (
    <main style={brand} className="mx-auto max-w-lg px-5 py-20">
      <span className="grid size-14 place-items-center rounded-full bg-[var(--brand)] text-white"><Check size={28} /></span>
      <h1 className="mt-6 font-display text-4xl font-extrabold tracking-[-0.03em]">Request sent!</h1>
      <p className="mt-3 text-lg text-muted">{b.name} will send your quote by text and email. You&apos;ll be able to pick an option and hold your date online.</p>
      <a href={`/s/${slug}`} className="mt-10 inline-block text-sm underline">Back to {b.name}</a>
    </main>
  );

  return (
    <main style={brand} className="min-h-dvh bg-white">
      <header className="border-b border-line"><div className="mx-auto flex h-16 max-w-2xl items-center px-5"><a href={`/s/${slug}`} className="font-display text-lg font-extrabold tracking-tight">{b.name}</a></div></header>
      <form onSubmit={submit} className="mx-auto max-w-2xl space-y-8 px-5 py-10">
        <div><h1 className="font-display text-4xl font-extrabold tracking-[-0.03em]">Request a quote</h1><p className="mt-2 text-muted">{cake ? "Tell us about your cake. Photos of designs you love help the most." : "Tell us about your event. Photos of looks you love help the most."}</p></div>

        <fieldset><legend className="mb-2 text-sm font-medium">What&apos;s the occasion?</legend>
          <div className="flex flex-wrap gap-2">{ev.eventTypes.map((x) => <button type="button" key={x} className={chip(f.eventType === x)} onClick={() => setF({ ...f, eventType: x })}>{x}</button>)}</div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block"><span className="mb-2 block text-sm font-medium">{cake ? "Date you need it" : "Event date"}</span><input type="date" className={input} value={f.eventDate} onChange={(e) => setF({ ...f, eventDate: e.target.value })} /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium">Guests <span className="font-normal text-muted">(about)</span></span><input inputMode="numeric" className={input} value={f.guests} onChange={(e) => setF({ ...f, guests: e.target.value })} /></label>
        </div>
        {day && <p className={clsx("-mt-5 text-sm", day.open ? "text-success" : "text-muted")}>{day.open ? "Good news: that date is open." : reason[day.reason ?? ""] ?? ""}</p>}

        {!cake && <div className="grid gap-4 sm:grid-cols-2">
          <label className="block"><span className="mb-2 block text-sm font-medium">Venue</span><input className={input} value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} placeholder="Our backyard, The Grand Hall…" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium">Venue address</span><input className={input} value={f.venueAddress} onChange={(e) => setF({ ...f, venueAddress: e.target.value })} placeholder="Street, city" /></label>
        </div>}

        <div>
          <span className="mb-2 block text-sm font-medium">Colors</span>
          <div className="flex flex-wrap items-center gap-2">
            {colors.map((c) => <span key={c} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--brand)_12%,white)] px-4 text-sm">{c}<button type="button" aria-label={`Remove ${c}`} onClick={() => setColors(colors.filter((x) => x !== c))}><X size={14} /></button></span>)}
            <input className="h-10 min-w-40 flex-1 rounded-full border border-line px-4 text-sm outline-none focus:border-ink" value={color} onChange={(e) => setColor(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addColor(); } }} onBlur={addColor} placeholder={colors.length ? "Add another" : ev.colorHint} />
          </div>
        </div>

        <fieldset><legend className="mb-2 text-sm font-medium">How big are you thinking?</legend>
          <div className="flex flex-wrap gap-2">{ev.sizes.map((x) => <button type="button" key={x} className={chip(f.size === x)} onClick={() => setF({ ...f, size: x })}>{x}</button>)}</div>
        </fieldset>
        <fieldset><legend className="mb-2 text-sm font-medium">Budget</legend>
          <div className="flex flex-wrap gap-2">{ev.budgets.map((x) => <button type="button" key={x} className={chip(f.budget === x)} onClick={() => setF({ ...f, budget: x })}>{x}</button>)}</div>
        </fieldset>

        <div>
          <span className="mb-2 block text-sm font-medium">Inspiration photos <span className="font-normal text-muted">(up to 5)</span></span>
          <div className="flex flex-wrap gap-3">
            {photos.map((p) => <div key={p} className="relative"><img src={p} alt="" className="size-24 rounded-xl object-cover" /><button type="button" aria-label="Remove photo" onClick={() => setPhotos(photos.filter((x) => x !== p))} className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-ink text-white"><X size={12} /></button></div>)}
            {Array.from({ length: uploading }, (_, i) => <div key={`u${i}`} className="grid size-24 animate-pulse place-items-center rounded-xl bg-tint text-xs text-muted">Uploading</div>)}
            {photos.length + uploading < 5 && <label className="grid size-24 cursor-pointer place-items-center rounded-xl border-2 border-dashed border-line text-muted hover:border-ink"><ImagePlus size={22} /><input type="file" accept="image/*" multiple className="hidden" onChange={(e) => upload(e.target.files)} /></label>}
          </div>
        </div>

        <label className="block"><span className="mb-2 block text-sm font-medium">Anything else?</span><textarea className={clsx(input, "h-28 py-3")} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} placeholder={cake ? "Flavors, writing on the cake, allergies, pickup or delivery…" : "Theme, where it goes, what time guests arrive…"} /></label>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block"><span className="mb-2 block text-sm font-medium">Your name</span><input required autoComplete="name" className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium">Email</span><input required type="email" autoComplete="email" className={input} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium">Mobile</span><input type="tel" autoComplete="tel" className={input} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        </div>

        {error && <p role="alert" className="rounded-xl bg-danger/10 p-3 text-sm text-danger">{error}</p>}
        <button type="submit" disabled={busy || uploading > 0} className="inline-flex h-12 w-full items-center justify-center rounded-full bg-[var(--brand)] px-6 font-semibold text-white disabled:opacity-50">{busy ? "Sending…" : "Send my request"}</button>
      </form>
    </main>
  );
}
