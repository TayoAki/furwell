"use client";
import { words } from "@/lib/words";
import { PlanGate } from "@/components/plan-gate";
import { Copy, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Input } from "@/components/ui";
import { api, errMsg, uploadImage } from "@/lib/api";

/* ------------------------------------------------ own domain ------------------------------------------------ */

export function DomainPanel({ b, onChange }: { b: string; onChange: () => void }) {
  const list = useApi(`${b}/site/domains`);
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (k: string, fn: () => Promise<unknown>) => { setBusy(k); setError(null); try { await fn(); list.reload(); onChange(); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); } };
  const rows: any[] = list.data?.domains ?? [];
  return (
    <Card className="space-y-4 p-5">
      <PlanGate feature="customDomain" what="Your own domain" />
      <div><h2 className="font-semibold">Your own domain</h2><p className="mt-1 text-sm text-muted">Use a domain you own, like www.yourbusiness.com. We handle the security certificate. Tip: connect the www. version, then set the bare domain to forward to it at your registrar; most registrars can&apos;t point a bare domain at another host.</p></div>
      {list.data && !list.data.available && <p className="rounded-lg bg-warning-tint p-3 text-sm">Custom domains aren&apos;t switched on on this server yet.</p>}
      {rows.map((d) => (
        <div key={d.id} className="space-y-3 rounded-xl border border-line p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 break-all font-semibold">{d.domain}</span>
            {d.status === "active" ? <Badge tone="success">Live</Badge> : <Badge tone="warning">Waiting for DNS</Badge>}
            {d.status !== "active" && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => run(`c${d.id}`, () => api("POST", `${b}/site/domains/${d.id}/check`, {}))}><RefreshCw size={13} /> {busy === `c${d.id}` ? "Checking…" : "Check now"}</Button>}
            <button aria-label={`Remove ${d.domain}`} className="p-1 text-muted hover:text-danger" onClick={() => { if (confirm(`Disconnect ${d.domain}?`)) run(`d${d.id}`, () => api("DELETE", `${b}/site/domains/${d.id}`)); }}><Trash2 size={15} /></button>
          </div>
          {d.status !== "active" && (<>
            <p className="text-muted">Add {d.records.length === 1 ? "this record" : "these records"} where you bought the domain (GoDaddy, Namecheap, Squarespace, Cloudflare…). We check every few minutes and email you when it&apos;s live. DNS can take up to a few hours.</p>
            <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-left text-xs">
              <thead className="text-muted"><tr><th className="py-1.5 pr-3 font-medium">Type</th><th className="py-1.5 pr-3 font-medium">Name / Host</th><th className="py-1.5 pr-3 font-medium">Value</th><th /></tr></thead>
              <tbody>{d.records.map((r: any, i: number) => (
                <tr key={i} className="border-t border-line align-top">
                  <td className="py-2 pr-3 font-semibold">{r.type}</td>
                  <td className="py-2 pr-3 font-mono">{r.host}</td>
                  <td className="break-all py-2 pr-3 font-mono">{r.value}</td>
                  <td className="py-2 text-right">{r.ok ? <span className="text-success">✓</span> : <button aria-label="Copy value" onClick={() => navigator.clipboard.writeText(r.value)} className="text-muted hover:text-ink"><Copy size={13} /></button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
            {d.error && <p className="text-xs text-danger">{d.error}</p>}
          </>)}
        </div>
      ))}
      {rows.length < 2 && list.data?.available && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run("add", async () => { await api("POST", `${b}/site/domains`, { domain }); setDomain(""); }); }}>
          <Input aria-label="Your domain" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="www.yourbusiness.com" />
          <Button disabled={busy === "add" || domain.trim().length < 4}>{busy === "add" ? "Adding…" : "Connect"}</Button>
        </form>
      )}
      <ErrorText error={error} />
    </Card>
  );
}

/* ------------------------------------------------ analytics ------------------------------------------------ */

const PET_STEP_NAMES = ["Address", "Dogs", "Plan", "Yard", "Details", "Confirm"];

export function AnalyticsPanel({ b, scoop }: { b: string; scoop: boolean }) {
  const [days, setDays] = useState(30);
  const [now] = useState(() => Date.now());
  const w = words(useBusiness().business.industry);
  const STEP_NAMES = w.pets ? PET_STEP_NAMES : ["Address", w.unitsLabel, "Plan", "Details", "Contact", "Confirm"];
  const a = useApi(`${b}/site/analytics?days=${days}`);
  const d = a.data;
  // Every day in the range, so quiet days show as gaps instead of one stretched bar.
  const byDay = new Map<string, { visitors: number; signups: number }>((d?.daily ?? []).map((x: any) => [x.day, x]));
  const series = Array.from({ length: days }, (_, i) => {
    const t = new Date(now - (days - 1 - i) * 86_400_000);
    const day = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
    return { day, visitors: byDay.get(day)?.visitors ?? 0, signups: byDay.get(day)?.signups ?? 0 };
  });
  const max = Math.max(1, ...series.map((x) => x.visitors));
  const top = Math.max(1, d?.visitors ?? 0);
  const funnel: { label: string; n: number }[] = d ? [
    { label: "Visited", n: d.visitors },
    ...(scoop ? [{ label: "ZIP served", n: d.served }] : []),
    ...STEP_NAMES.map((label, i) => ({ label: `Reached ${label.toLowerCase()}`, n: d.steps.find((s: any) => s.step === i + 1)?.sessions ?? 0 })).filter((_, i) => scoop || i === 0),
    { label: "Signed up", n: d.signups },
  ] : [];
  return (
    <Card className="space-y-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="font-semibold">Visitors</h2><p className="text-sm text-muted">Built in and cookie-free. Counts visits, not people.</p></div>
        <div className="flex rounded-lg border border-line p-0.5 text-sm">{[7, 30, 90].map((n) => <button key={n} onClick={() => setDays(n)} aria-pressed={days === n} className={`rounded-md px-2.5 py-1 ${days === n ? "bg-ink text-white" : "text-muted"}`}>{n}d</button>)}</div>
      </div>
      {!d ? <p className="text-sm text-muted">Loading…</p> : d.visitors === 0 ? <p className="rounded-lg bg-tint p-4 text-sm">No visits yet. Share your link and numbers show up here within a minute.</p> : (<>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[["Visits", d.visitors], ["Sign-ups", d.signups], ["Conversion", `${d.conversion}%`], [scoop ? "Outside your area" : "Page views", scoop ? d.unserved : d.views]].map(([k, v]) => (
            <div key={k as string}><dt className="text-xs text-muted">{k}</dt><dd className="font-display text-2xl font-bold tabular-nums">{v}</dd></div>
          ))}
        </dl>
        <div>
          <p className="mb-2 flex justify-between text-xs text-muted"><span>Visits per day</span><span>peak {max}</span></p>
          <div className="flex h-20 items-end gap-px border-b border-line" role="img" aria-label={`Visits per day over ${days} days, peak ${max}`}>
            {series.map((x) => <div key={x.day} title={`${x.day}: ${x.visitors} visits, ${x.signups} sign-ups`} className={`flex-1 rounded-t-[2px] ${x.visitors ? "bg-ink" : ""}`} style={{ height: x.visitors ? `${Math.max(6, (x.visitors / max) * 100)}%` : 0 }} />)}
          </div>
          <p className="mt-1 flex justify-between text-[11px] text-muted"><span>{series[0]!.day.slice(5)}</span><span>today</span></p>
        </div>
        <div className="space-y-1.5">
          <p className="text-xs text-muted">Where visits drop off</p>
          {funnel.map((f) => (
            <div key={f.label} className="grid grid-cols-[9rem_1fr_2.5rem] items-center gap-2 text-sm">
              <span className="truncate text-muted">{f.label}</span>
              <span className="h-2.5 rounded-full bg-tint"><span className="block h-2.5 rounded-full bg-ink" style={{ width: `${(f.n / top) * 100}%` }} /></span>
              <span className="text-right tabular-nums">{f.n}</span>
            </div>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 text-sm">
          <div><p className="mb-1.5 text-xs text-muted">Top sources</p><ul className="space-y-1">{d.sources.map((s: any) => <li key={s.source} className="flex justify-between gap-3"><span className="truncate">{s.source}</span><span className="tabular-nums text-muted">{s.visitors}</span></li>)}</ul></div>
          <div><p className="mb-1.5 text-xs text-muted">Devices</p><ul className="space-y-1">{d.devices.map((s: any) => <li key={s.device} className="flex justify-between gap-3 capitalize"><span>{s.device}</span><span className="tabular-nums text-muted">{s.visitors}</span></li>)}</ul></div>
        </div>
        <p className="text-xs text-muted">Tip: add <code>?utm_source=facebook</code> (or nextdoor, flyer, truck) to links you share to see which ones bring sign-ups.</p>
      </>)}
    </Card>
  );
}

/* ------------------------------------------------ ad tags ------------------------------------------------ */

export function TrackingFields({ s, set }: { s: any; set: (k: string, v: unknown) => void }) {
  return (
    <div className="space-y-3 text-sm">
      <p className="font-medium">Ads and outside analytics <span className="font-normal text-muted">(optional)</span></p>
      <label className="block space-y-1"><span className="text-muted">Google Analytics 4 ID</span><Input value={s.ga4Id ?? ""} onChange={(e) => set("ga4Id", e.target.value.trim() || null)} placeholder="G-XXXXXXXXXX" /></label>
      <label className="block space-y-1"><span className="text-muted">Meta (Facebook) Pixel ID</span><Input value={s.metaPixelId ?? ""} inputMode="numeric" onChange={(e) => set("metaPixelId", e.target.value.trim() || null)} placeholder="123456789012345" /></label>
      <p className="text-xs text-muted">Sign-ups are sent as a &ldquo;sign_up&rdquo; event to Google and a &ldquo;Lead&rdquo; to Meta, so you can measure ads. These tools use cookies; check what your area requires for consent.</p>
    </div>
  );
}

/* ------------------------------------------------ photos ------------------------------------------------ */

type Photo = { url: string; caption?: string };
type Pair = { before: string; after: string; caption?: string };

/** Gallery (up to 12) and before/after pairs (up to 6). Each change saves right away. Photos are resized before upload. */
export function PhotosPanel({ b, gallery, beforeAfter, show, onSaved }: { b: string; gallery: Photo[]; beforeAfter: Pair[]; show: boolean; onSaved: (site: any) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ before?: string }>({});
  const save = async (patch: Record<string, unknown>) => { const r = await api("PATCH", `${b}/site`, patch); onSaved(r.site); };
  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setError(null); try { await fn(); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); } };
  const up = (f: File) => uploadImage(`${b}/uploads`, f, "business_photo");
  const addPhotos = (files: FileList | null) => files && run("gallery", async () => {
    const room = 12 - gallery.length;
    const urls: string[] = [];
    for (const f of [...files].slice(0, room)) urls.push(await up(f));
    await save({ gallery: [...gallery, ...urls.map((url) => ({ url }))] });
  });
  const pick = (label: string, key: string, onFile: (f: File) => void, disabled = false) => (
    <label className={`inline-flex h-8 cursor-pointer items-center rounded-lg border border-line px-3 text-xs font-medium ${disabled ? "pointer-events-none opacity-50" : ""}`}>
      {busy === key ? "Uploading…" : label}
      <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
    </label>
  );
  return (
    <Card className="space-y-4 p-5 text-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Photos</h2>
        <label className="flex items-center gap-2"><input type="checkbox" checked={show} onChange={(e) => run("show", () => save({ showGallery: e.target.checked }))} /> Show on site</label>
      </div>
      <ErrorText error={error} />
      <div>
        <p className="font-medium">Gallery <span className="font-normal text-muted">({gallery.length}/12)</span></p>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {gallery.map((p, i) => (
            <div key={p.url} className="group relative">
              { }
              <img src={p.url} alt={p.caption ?? ""} loading="lazy" className="aspect-square w-full rounded-lg border border-line object-cover" />
              <button type="button" aria-label="Remove photo" onClick={() => run("gallery", () => save({ gallery: gallery.filter((_, j) => j !== i) }))} className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-white/90 text-ink shadow-sm"><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
        {gallery.length < 12 && (
          <label className="mt-2 inline-flex h-8 cursor-pointer items-center rounded-lg border border-line px-3 text-xs font-medium">
            {busy === "gallery" ? "Uploading…" : "Add photos"}
            <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
          </label>
        )}
      </div>
      <div>
        <p className="font-medium">Before and after <span className="font-normal text-muted">({beforeAfter.length}/6)</span></p>
        <div className="mt-2 space-y-2">
          {beforeAfter.map((p, i) => (
            <div key={p.after} className="flex items-center gap-2">
              { }
              <img src={p.before} alt="Before" loading="lazy" className="size-14 rounded-lg border border-line object-cover" />
              { }
              <img src={p.after} alt="After" loading="lazy" className="size-14 rounded-lg border border-line object-cover" />
              <Input className="h-8 flex-1" placeholder="Caption (optional)" defaultValue={p.caption ?? ""} onBlur={(e) => e.target.value !== (p.caption ?? "") && run("pair", () => save({ beforeAfter: beforeAfter.map((x, j) => (j === i ? { ...x, caption: e.target.value || undefined } : x)) }))} />
              <button type="button" aria-label="Remove pair" onClick={() => run("pair", () => save({ beforeAfter: beforeAfter.filter((_, j) => j !== i) }))} className="text-muted hover:text-danger"><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
        {beforeAfter.length < 6 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {pending.before ? <span className="text-xs text-muted">Before photo added. Now the after photo:</span> : null}
            {!pending.before
              ? pick("Add a before photo", "before", (f) => run("before", async () => setPending({ before: await up(f) })))
              : pick("Add the after photo", "after", (f) => run("after", async () => { const after = await up(f); await save({ beforeAfter: [...beforeAfter, { before: pending.before!, after }] }); setPending({}); }))}
            {pending.before && <button type="button" className="text-xs text-muted underline" onClick={() => setPending({})}>Cancel</button>}
          </div>
        )}
      </div>
      <p className="text-xs text-muted">Photos are resized and compressed before upload, and load only as visitors scroll to them.</p>
    </Card>
  );
}
