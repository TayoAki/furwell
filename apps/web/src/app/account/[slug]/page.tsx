"use client";
import { AlertTriangle, Check, CreditCard, LogOut } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { StripePay } from "@/components/stripe-pay";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Textarea } from "@/components/ui";
import { api, errMsg, session } from "@/lib/api";
import { FREQ_LABEL, money, WEEKDAY_LONG } from "@/lib/format";

const CARE: Record<string, string> = { scoop: "Yard visit", grooming: "Grooming", boarding: "Boarding", daycare: "Daycare" };
const STATUS: Record<string, string> = { requested: "Requested", confirmed: "Scheduled", checked_in: "Checked in", in_progress: "In progress", ready: "Ready", completed: "Done", cancelled: "Cancelled", no_show: "Missed", skipped: "Skipped" };
const BILLING: Record<string, string> = { per_visit: "Charged to your card after each visit", monthly: "Charged to your card once a month", manual: "Invoiced by the team" };

const when = (v: any) => {
  if (v.startsAt) return new Date(v.startsAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const d = new Date(`${v.checkIn}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return v.checkOut && v.checkOut !== v.checkIn ? `${d} – ${new Date(`${v.checkOut}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}` : d;
};

export default function AccountPage() {
  return <Suspense><Account /></Suspense>;
}

/** The customer's own page for one business: yard plan, visits, card, invoices and details. */
function Account() {
  const { slug } = useParams<{ slug: string }>();
  const offered = useSearchParams().get("addon");
  const router = useRouter();
  const [data, setData] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [cancel, setCancel] = useState<any | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await api("GET", `/public/me/account/${slug}`)); } catch (e) { setError(errMsg(e)); }
  }, [slug]);
  useEffect(() => {
    if (!session.get()) { router.replace(`/login?next=${encodeURIComponent(`/account/${slug}`)}`); return; }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load
    load();
  }, [load, router, slug]);

  const plan = async (id: string, status: string, reason?: string) => {
    setError(null);
    try { await api("PATCH", `/public/me/plans/${id}`, { status, reason }); setNote(status === "paused" ? "Paused. Upcoming visits are off the schedule until you resume." : status === "active" ? "Welcome back. Your visits are back on the schedule." : "Your plan is cancelled. Thanks for letting us look after your yard."); await load(); }
    catch (e) { setError(errMsg(e)); }
  };
  const startCard = async () => {
    setError(null);
    try { const s = await api("POST", `/public/me/businesses/${slug}/card/setup`, {}); setCard(s.clientSecret); } catch (e) { setError(errMsg(e)); }
  };
  const addOn = async (a: any) => {
    setError(null);
    try { const r = await api("POST", `/public/me/account/${slug}/addons`, { serviceId: a.id }); setNote(r.already ? `${a.name} is already on your next visit.` : `Added ${a.name} to your visit on ${new Date(`${r.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" })}.`); await load(); }
    catch (e) { setError(errMsg(e)); }
  };
  const cardSaved = async () => {
    setCard(null);
    const r = await api("POST", `/public/me/account/${slug}/card/saved`, {}).catch(() => ({ paid: 0 }));
    setNote(r.paid ? `Card saved, and we've paid ${r.paid} open invoice${r.paid > 1 ? "s" : ""} with it.` : "Card saved.");
    await load();
  };

  if (!data) return <main className="mx-auto max-w-3xl px-5 py-16 text-sm text-muted">{error ? <ErrorText error={error} /> : "Loading your account…"}</main>;
  const b = data.business;
  const accent = b.brandColor ?? "#111111";
  const open = data.invoices.filter((i: any) => i.status === "open" && i.total > i.paid);

  return (
    <main className="min-h-dvh bg-canvas" style={{ ["--accent" as string]: accent }}>
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-5 py-4">
          {b.logoUrl ? <img src={b.logoUrl} alt="" className="h-9 w-9 rounded-lg object-cover" /> : <span className="grid h-9 w-9 place-items-center rounded-lg font-bold text-white" style={{ background: accent }}>{b.name[0]}</span>}
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{b.name}</p>
            <p className="text-xs text-muted">Your account</p>
          </div>
          <Link href="/account" className="text-sm text-muted hover:text-ink">All accounts</Link>
          <button aria-label="Sign out" className="text-muted hover:text-ink" onClick={() => { session.clear(); router.replace("/login"); }}><LogOut size={18} /></button>
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-5 px-5 py-8">
        <ErrorText error={error} />
        {note && <p className="flex items-center gap-2 rounded-lg bg-success-tint px-3 py-2 text-sm text-success"><Check size={16} /> {note}</p>}
        {!data.client && (
          <Card className="p-6 text-sm">
            <p className="font-semibold">You don&apos;t have an account with {b.name} yet.</p>
            <p className="mt-1 text-muted">Sign up or book first, and your visits and invoices will show up here.</p>
            <Link className="mt-4 inline-block font-semibold underline" href={b.careTypes.includes("scoop") ? `/s/${b.slug}/start` : `/b/${b.slug}`}>Get started</Link>
          </Card>
        )}

        {data.client?.paymentFailed && (
          <div className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-tint p-4 text-sm">
            <AlertTriangle className="mt-0.5 shrink-0 text-warning" size={18} />
            <div className="flex-1"><p className="font-semibold">We couldn&apos;t charge your card.</p><p className="text-muted">Update your card below and we&apos;ll try again right away.</p></div>
          </div>
        )}

        {data.plans.filter((p: any) => p.status !== "cancelled").map((p: any) => (
          <Card key={p.id} className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="font-display text-xl font-bold">{p.service}</h1>
                <p className="mt-1 text-sm text-muted">
                  {FREQ_LABEL[p.frequency] ?? p.frequency}{p.weekdays.length ? ` on ${p.weekdays.map((d: number) => WEEKDAY_LONG[d]).join(" and ")}` : ""} · {p.dogCount} dog{p.dogCount > 1 ? "s" : ""} · {money(p.pricePerVisit)} a visit
                </p>
                <p className="text-sm text-muted">{BILLING[p.billing]}</p>
              </div>
              <Badge tone={p.status === "active" ? "success" : "warning"}>{p.status === "active" ? "Active" : "Paused"}</Badge>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {p.status === "active" ? <Button variant="secondary" onClick={() => plan(p.id, "paused")}>Pause visits</Button> : <Button onClick={() => plan(p.id, "active")}>Resume visits</Button>}
              <Button variant="ghost" onClick={() => setCancel({ id: p.id, reason: "" })}>Cancel plan</Button>
            </div>
          </Card>
        ))}

        {data.client && data.addons.length > 0 && data.plans.some((p: any) => p.status === "active") && (
          <Card className="p-5">
            <h2 className="font-semibold">Add to your next visit</h2>
            <ul className="mt-3 divide-y divide-line text-sm">
              {[...data.addons].sort((a: any, z: any) => Number(z.id === offered) - Number(a.id === offered)).map((a: any) => {
                const on = (data.upcoming[0]?.services ?? []).includes(a.name);
                return (
                  <li key={a.id} className={`flex items-center justify-between gap-3 py-3 ${a.id === offered ? "font-medium" : ""}`}>
                    <span>{a.name} · {money(a.price)}{a.description && <span className="block text-xs font-normal text-muted">{a.description}</span>}</span>
                    {on ? <Badge tone="success">Added</Badge> : <Button size="sm" variant={a.id === offered ? "primary" : "secondary"} onClick={() => addOn(a)}>Add</Button>}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {data.client && (
          <section className="grid gap-5 md:grid-cols-2">
            <Card className="p-5">
              <h2 className="font-semibold">Coming up</h2>
              {data.upcoming.length ? (
                <ul className="mt-3 divide-y divide-line text-sm">
                  {data.upcoming.slice(0, 6).map((v: any) => (
                    <li key={v.id} className="flex items-center justify-between gap-3 py-2">
                      <span><span className="font-medium">{when(v)}</span><span className="block text-xs text-muted">{v.services[0] ?? CARE[v.careType]}</span></span>
                      <Badge>{STATUS[v.status] ?? v.status}</Badge>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 text-sm text-muted">Nothing scheduled.</p>}
              {!b.careTypes.includes("scoop") && <Link href={`/b/${b.slug}`} className="mt-3 inline-block text-sm font-semibold underline">Book a visit</Link>}
            </Card>

            <Card className="p-5">
              <h2 className="font-semibold">Payment</h2>
              {data.cards.length ? data.cards.map((k: any) => (
                <p key={k.last4} className="mt-3 flex items-center gap-2 text-sm"><CreditCard size={16} /> <span className="capitalize">{k.brand}</span> ending {k.last4} <span className="text-muted">· expires {k.expMonth}/{String(k.expYear).slice(-2)}</span></p>
              )) : <p className="mt-3 text-sm text-muted">No card on file.</p>}
              {card ? <div className="mt-4"><StripePay clientSecret={card} mode="setup" label="Save card" onDone={cardSaved} /></div>
                : <Button className="mt-4" variant="secondary" onClick={startCard}>{data.cards.length ? "Update card" : "Add a card"}</Button>}
              {open.length > 0 && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="text-sm font-semibold">To pay</p>
                  <ul className="mt-2 space-y-2 text-sm">
                    {open.map((i: any) => (
                      <li key={i.id} className="flex items-center justify-between gap-3">
                        <span>Invoice #{i.number} · {money(i.total - i.paid)}</span>
                        <Link href={i.link} className="font-semibold underline">Pay now</Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          </section>
        )}

        {data.client && (
          <Card className="p-5">
            <h2 className="font-semibold">History</h2>
            {data.past.length || data.invoices.length ? (
              <div className="mt-3 grid gap-6 md:grid-cols-2">
                <ul className="divide-y divide-line text-sm">
                  {data.past.slice(0, 10).map((v: any) => (
                    <li key={v.id} className="flex items-center justify-between gap-3 py-2">
                      <span><span className="font-medium">{when(v)}</span><span className="block text-xs text-muted">{v.services[0] ?? CARE[v.careType]}</span></span>
                      <span className="flex items-center gap-2 text-xs">
                        {v.proofPhotoUrl && <a href={v.proofPhotoUrl} target="_blank" rel="noreferrer" className="underline">Photo</a>}
                        <Badge tone={v.status === "completed" ? "success" : v.status === "cancelled" || v.status === "skipped" ? "danger" : "neutral"}>{STATUS[v.status] ?? v.status}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
                <ul className="divide-y divide-line text-sm">
                  {data.invoices.slice(0, 10).map((i: any) => (
                    <li key={i.id} className="flex items-center justify-between gap-3 py-2">
                      <span><span className="font-medium">#{i.number} · {money(i.total)}</span><span className="block text-xs text-muted">{new Date(i.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}{i.note ? ` · ${i.note}` : ""}</span></span>
                      <Link href={i.link} className="text-xs underline">{i.status === "paid" ? "Receipt" : "View"}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : <p className="mt-3 text-sm text-muted">Your past visits and receipts will show up here.</p>}
          </Card>
        )}

        {data.client && <Details slug={slug} client={data.client} scoop={b.careTypes.includes("scoop")} onSaved={() => { setNote("Saved."); load(); }} />}
        {b.phone && <p className="text-center text-sm text-muted">Questions? Call or text {b.name} at <a className="underline" href={`tel:${b.phone}`}>{b.phone}</a>.</p>}
      </div>

      <Modal open={!!cancel} onClose={() => setCancel(null)} title="Cancel your plan?">
        <div className="space-y-4 text-sm">
          <p className="text-muted">Upcoming visits will be removed. You can pause instead if you just need a break.</p>
          <Field label="Mind telling us why? (optional)"><Textarea value={cancel?.reason ?? ""} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} placeholder="Moving, budget, doing it myself…" /></Field>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => { const id = cancel.id; setCancel(null); plan(id, "paused"); }}>Pause instead</Button>
            <Button variant="danger" onClick={() => { const c = cancel; setCancel(null); plan(c.id, "cancelled", c.reason.trim() || undefined); }}>Cancel plan</Button>
          </div>
        </div>
      </Modal>
    </main>
  );
}

function Details({ slug, client, scoop, onSaved }: { slug: string; client: any; scoop: boolean; onSaved: () => void }) {
  const [f, setF] = useState({ phone: client.phone ?? "", gateCode: client.gateCode ?? "", accessNotes: client.accessNotes ?? "", marketingOptIn: !!client.marketingOptIn });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try { await api("PATCH", `/public/me/account/${slug}`, { phone: f.phone.trim() || null, gateCode: f.gateCode.trim() || null, accessNotes: f.accessNotes, marketingOptIn: f.marketingOptIn }); onSaved(); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Card className="space-y-4 p-5">
      <h2 className="font-semibold">Your details</h2>
      <ErrorText error={error} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Mobile number"><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        {scoop && <Field label="Gate code"><Input value={f.gateCode} onChange={(e) => setF({ ...f, gateCode: e.target.value })} /></Field>}
      </div>
      {client.address && <p className="text-sm text-muted">Service address: {client.address}. To change it, contact us.</p>}
      <Field label={scoop ? "Yard notes for the tech" : "Notes for the team"}><Textarea value={f.accessNotes} onChange={(e) => setF({ ...f, accessNotes: e.target.value })} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.marketingOptIn} onChange={(e) => setF({ ...f, marketingOptIn: e.target.checked })} /> Text me occasional offers</label>
      <Button onClick={save}>Save details</Button>
    </Card>
  );
}
