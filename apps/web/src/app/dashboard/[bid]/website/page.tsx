"use client";
import { Copy, ExternalLink, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Textarea } from "@/components/ui";
import { AnalyticsPanel, DomainPanel, PhotosPanel, TrackingFields } from "@/components/site-panels";
import { api, errMsg, uploadImage } from "@/lib/api";

const SWATCHES = ["#2f7d4f", "#0f7aa8", "#5b4bdb", "#b4561f", "#c2185b", "#111111"];

/** Instant website editor: live preview on the right, everything optional. */
export default function WebsitePage() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const data = useApi(`${b}/site`);
  const [s, setS] = useState<any | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const welcome = useSearchParams().get("welcome") === "1";
  useEffect(() => { if (data.data && !s) setS(data.data.site); }, [data.data, s]);
  if (!s || !data.data) return <PageHeader title="Website" sub="Loading…" />;
  const url: string = data.data.url;
  const set = (k: string, v: unknown) => setS({ ...s, [k]: v });
  const act = async (key: string, fn: () => Promise<any>, ok: string) => {
    setBusy(key); setError(null); setSaved(null);
    try { const r = await fn(); if (r?.site) setS(r.site); setSaved(ok); setRev((x) => x + 1); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  const save = (patch?: Record<string, unknown>) => act("save", () => api("PATCH", `${b}/site`, patch ?? { published: s.published, headline: s.headline, subhead: s.subhead, about: s.about, brandColor: s.brandColor, logoUrl: s.logoUrl, heroImageUrl: s.heroImageUrl, showPricing: s.showPricing, showReviews: s.showReviews, showArea: s.showArea, ga4Id: s.ga4Id || null, metaPixelId: s.metaPixelId || null, faq: s.faq.filter((f: any) => f.q.trim() && f.a.trim()) }), "Saved. Your site is updated.");
  const upload = async (k: "logoUrl" | "heroImageUrl", f?: File) => { if (!f) return; await act(k, async () => { const u = await uploadImage(`${b}/uploads`, f, "business_photo"); return api("PATCH", `${b}/site`, { [k]: u }); }, "Photo added."); };

  return (
    <>
      <PageHeader title="Website" sub="Your site is written from your services, prices and service area, and it's live as soon as you sign up. Change anything you like." />
      <div className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white p-3 text-sm">
        {s.published ? <Badge tone="success">Live</Badge> : <Badge>Hidden</Badge>}
        <code className="min-w-0 flex-1 truncate">{url}</code>
        {data.data.furwellUrl && data.data.furwellUrl !== url && <span className="hidden text-xs text-muted lg:inline">also at {data.data.furwellUrl.replace(/^https?:\/\//, "")}</span>}
        <Button size="sm" variant="secondary" onClick={() => { navigator.clipboard.writeText(url); setSaved("Link copied."); }}><Copy size={14} /> Copy link</Button>
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 font-medium"><ExternalLink size={14} /> Open</a>
        <Button size="sm" variant={s.published ? "secondary" : "primary"} disabled={busy === "save"} onClick={() => { set("published", !s.published); save({ published: !s.published }); }}>{s.published ? "Hide site" : "Publish site"}</Button>
      </div>
      {welcome && (
        <div className="mb-5 rounded-2xl bg-ink p-5 text-white">
          <p className="font-display text-xl font-bold">Your website is live.</p>
          <p className="mt-1 text-sm text-white/75">Customers can check their ZIP, pick a plan, tell you about their yard and get their first visit booked, without calling you. Share the link above on Facebook, Nextdoor, your truck and your Google profile. Draw your service area so the ZIP check knows where you go.</p>
          <a href={`/dashboard/${business.id}/areas`} className="mt-3 inline-block rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink">Draw your service area</a>
        </div>
      )}
      <ErrorText error={error} />
      {saved && <p className="mb-3 text-sm text-success" role="status">{saved}</p>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,440px)_1fr]">
        <div className="space-y-5">
          <AnalyticsPanel b={b} scoop={s.focus === "scoop"} />
          <DomainPanel b={b} onChange={() => data.reload()} />
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Words</h2>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={!data.data.aiAvailable || !!busy} title={data.data.aiAvailable ? undefined : "Needs the AI key on the server"} onClick={() => act("ai", () => api("POST", `${b}/site/generate`, {}), "New copy written. Edit anything, then Save.")}><Sparkles size={14} /> {busy === "ai" ? "Writing…" : "Write it for me"}</Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act("reset", () => api("POST", `${b}/site/reset`, {}), "Back to the default words.")}><RotateCcw size={14} /> Reset</Button>
              </div>
            </div>
            <Field label="Headline"><Input value={s.headline} maxLength={120} onChange={(e) => set("headline", e.target.value)} /></Field>
            <Field label="Under the headline"><Textarea rows={3} value={s.subhead} maxLength={400} onChange={(e) => set("subhead", e.target.value)} /></Field>
            <Field label="About you"><Textarea rows={4} value={s.about} maxLength={1200} onChange={(e) => set("about", e.target.value)} /></Field>
          </Card>

          <Card className="space-y-4 p-5">
            <h2 className="font-semibold">Look</h2>
            <Field label="Brand color">
              <div className="flex flex-wrap items-center gap-2">
                {SWATCHES.map((c) => <button key={c} type="button" aria-label={`Use ${c}`} aria-pressed={s.brandColor === c} onClick={() => set("brandColor", c)} className={`size-8 rounded-full ring-offset-2 ${s.brandColor === c ? "ring-2 ring-ink" : ""}`} style={{ background: c }} />)}
                <input type="color" aria-label="Custom color" value={s.brandColor} onChange={(e) => set("brandColor", e.target.value)} className="size-8 cursor-pointer rounded-full border border-line" />
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-3 text-sm">
              {(["logoUrl", "heroImageUrl"] as const).map((k) => (
                <div key={k} className="space-y-2">
                  <p className="font-medium">{k === "logoUrl" ? "Logo" : "Main photo"}</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {s[k] ? <img src={s[k]} alt="" className={`w-full rounded-lg border border-line object-cover ${k === "logoUrl" ? "aspect-square max-w-20" : "aspect-[4/3]"}`} /> : <p className="text-xs text-muted">{k === "logoUrl" ? "We'll use your first initial." : "We'll show what each visit includes."}</p>}
                  <div className="flex gap-2">
                    <label className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-line px-3 text-xs font-medium">{busy === k ? "Uploading…" : s[k] ? "Replace" : "Upload"}<input type="file" accept="image/*" className="sr-only" onChange={(e) => upload(k, e.target.files?.[0])} /></label>
                    {s[k] && <button type="button" className="text-xs text-muted underline" onClick={() => { set(k, null); save({ [k]: null }); }}>Remove</button>}
                  </div>
                </div>
              ))}
            </div>
            <TrackingFields s={s} set={set} />
            <fieldset className="space-y-2 text-sm"><legend className="mb-1 font-medium">Sections</legend>
              {([["showPricing", "Pricing table"], ["showArea", "Service area"], ["showReviews", "Reviews (4 and 5 stars)"]] as const).map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={!!s[k]} onChange={(e) => set(k, e.target.checked)} /> {l}</label>)}
            </fieldset>
          </Card>

          <PhotosPanel b={b} gallery={s.gallery ?? []} beforeAfter={s.beforeAfter ?? []} show={s.showGallery !== false} onSaved={(site) => { setS({ ...s, gallery: site.gallery, beforeAfter: site.beforeAfter, showGallery: site.showGallery }); setRev((x) => x + 1); }} />

          <Card className="space-y-3 p-5">
            <h2 className="font-semibold">Questions people ask</h2>
            {s.faq.map((f: any, i: number) => (
              <div key={i} className="space-y-2 rounded-lg border border-line p-3">
                <div className="flex gap-2"><Input aria-label={`Question ${i + 1}`} value={f.q} onChange={(e) => set("faq", s.faq.map((x: any, j: number) => (j === i ? { ...x, q: e.target.value } : x)))} /><button type="button" aria-label="Remove question" onClick={() => set("faq", s.faq.filter((_: any, j: number) => j !== i))} className="px-2 text-muted hover:text-danger"><Trash2 size={15} /></button></div>
                <Textarea aria-label={`Answer ${i + 1}`} rows={2} value={f.a} onChange={(e) => set("faq", s.faq.map((x: any, j: number) => (j === i ? { ...x, a: e.target.value } : x)))} />
              </div>
            ))}
            {s.faq.length < 12 && <Button size="sm" variant="ghost" onClick={() => set("faq", [...s.faq, { q: "", a: "" }])}><Plus size={14} /> Add a question</Button>}
          </Card>
          <div className="sticky bottom-4 flex gap-2"><Button className="shadow-lg" disabled={!!busy} onClick={() => save()}>{busy === "save" ? "Saving…" : "Save changes"}</Button></div>
        </div>

        <div className="min-w-0">
          <div className="sticky top-4 overflow-hidden rounded-2xl border border-line bg-white">
            <div className="flex items-center justify-between border-b border-line px-4 py-2 text-xs text-muted"><span>Preview (saved version)</span><button className="underline" onClick={() => setRev((x) => x + 1)}>Refresh</button></div>
            <iframe ref={frame} key={rev} title="Website preview" src={`/s/${business.slug}?preview=1&v=${rev}`} className="h-[calc(100vh-180px)] min-h-[600px] w-full" />
          </div>
        </div>
      </div>
    </>
  );
}
