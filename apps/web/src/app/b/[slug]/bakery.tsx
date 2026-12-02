"use client";
import { Alerts } from "@/components/bakery-alerts";
import { priceOptions, type Chosen, type OptionGroup, type OptionRule } from "@furwell/core";
import clsx from "clsx";
import { Cake, Check, Clock, Minus, Plus, ShoppingBag, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { StripePay } from "@/components/stripe-pay";
import { Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { api, ApiError, errMsg, session } from "@/lib/api";
import { longDate, money } from "@/lib/format";
import { stripeKey } from "@/lib/public-config";

type Item = { id: string; name: string; description: string; category: string; price: number; photoUrl: string | null; isAddon: boolean; options: OptionGroup[]; rules: OptionRule[]; customQuote: boolean; subscribable: boolean; contains: string | null; ingredients: string | null; left?: number | null };
type Line = { key: string; item: Item; quantity: number; chosen: Chosen; labels: string[]; unit: number; frequency?: "weekly" | "biweekly" };
type Slot = { windowId: string; date: string; name: string; label: string; open: boolean; reason: string | null; left: number | null; delivery: boolean };

const today = () => new Date().toISOString().slice(0, 10);
const until = (t: string) => {
  const ms = Date.parse(t) - Date.now();
  if (ms <= 0) return "now";
  const h = Math.floor(ms / 3_600_000), d = Math.floor(h / 24);
  return d >= 1 ? `${d}d ${h % 24}h` : h >= 1 ? `${h}h ${Math.floor((ms % 3_600_000) / 60_000)}m` : `${Math.max(1, Math.floor(ms / 60_000))}m`;
};
const WHY: Record<string, string> = { closed: "Closed", full: "Full", blackout: "Closed", too_far: "Too far ahead", past: "Past" };

/** Bakery storefront: menu with options, pickup or delivery times, drops with countdowns, weekly pickups, checkout. */
export function BakeryShop({ page, dropParam }: { page: any; dropParam?: string | null }) {
  const b = page.business;
  const slug: string = b.slug;
  const [menu, setMenu] = useState<{ items: Item[]; windows: any[]; terms: any } | null>(null);
  const [dropsList, setDrops] = useState<any[]>([]);
  const [drop, setDrop] = useState<any | null>(null);
  const [picking, setPicking] = useState<Item | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [fulfillment, setFulfillment] = useState<"pickup" | "delivery">("pickup");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [tipPct, setTipPct] = useState(0);
  const [quote, setQuote] = useState<any | null>(null);
  const [auth, setAuth] = useState<{ step: "idle" | "email" | "code"; email: string; code: string; dev?: string }>({ step: "idle", email: "", code: "" });
  const [sign, setSign] = useState<any[] | null>(null);
  const [signedName, setSignedName] = useState("");
  const [done, setDone] = useState<{ order: any | null; plans: number; window: string | null } | null>(null);
  const [pay, setPay] = useState<{ secret: string; amount: number } | null>(null);
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api("GET", `/public/businesses/${slug}/menu`).then(setMenu).catch((e) => setError(errMsg(e)));
    api("GET", `/public/businesses/${slug}/drops`).then((r) => { setDrops(r.drops); if (dropParam) setDrop(r.drops.find((d: any) => d.id === dropParam) ?? null); }).catch(() => null);
  }, [slug, dropParam]);
  // Pickup times for the cart's mode (menu or the chosen drop).
  useEffect(() => {
    setSlot(null);
    const q = drop ? `&dropId=${drop.id}` : "";
    api("GET", `/public/businesses/${slug}/pickup-times?from=${today()}&days=28&fulfillment=${fulfillment}${q}`).then((r) => setSlots(r.times)).catch(() => setSlots([]));
  }, [slug, fulfillment, drop]);
  const oneTime = lines.filter((l) => !l.frequency);
  const items = oneTime.map((l) => ({ serviceId: l.item.id, quantity: l.quantity, chosen: l.chosen }));
  const sub = oneTime.reduce((a, l) => a + l.unit * l.quantity, 0);
  const tip = menu?.terms.tipsEnabled ? Math.round((sub * tipPct) / 100) : 0;
  const key = JSON.stringify([items, slot?.windowId, slot?.date, fulfillment, address, tip, drop?.id]);
  useEffect(() => {
    setQuote(null);
    if (!slot || !items.length || (fulfillment === "delivery" && address.trim().length < 6)) return;
    const t = setTimeout(() => api("POST", `/public/businesses/${slug}/cart`, { date: slot.date, windowId: slot.windowId, fulfillment, address: fulfillment === "delivery" ? address : undefined, tip, items, dropId: drop?.id }).then((r) => { setQuote(r.quote); setError(null); }).catch((e) => setError(errMsg(e))), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const groups = useMemo(() => {
    const src: Item[] = drop ? drop.items.map((i: any) => ({ ...i, id: i.serviceId, category: drop.name, isAddon: false, customQuote: false, subscribable: false, contains: null, ingredients: null })) : (menu?.items ?? []);
    const m = new Map<string, Item[]>();
    for (const i of src) m.set(i.category, [...(m.get(i.category) ?? []), i]);
    return [...m];
  }, [menu, drop]);
  const byDate = useMemo(() => { const m = new Map<string, Slot[]>(); for (const s of slots) m.set(s.date, [...(m.get(s.date) ?? []), s]); return [...m]; }, [slots]);
  const dropOpen = drop?.state === "open";

  const addLine = (item: Item, chosen: Chosen, quantity: number, frequency?: "weekly" | "biweekly") => {
    const o = priceOptions(item.options ?? [], item.rules ?? [], chosen);
    if (!o.ok) return o.error;
    const k = `${item.id}|${JSON.stringify(chosen)}|${frequency ?? ""}`;
    setLines((ls) => { const hit = ls.find((l) => l.key === k); return hit ? ls.map((l) => (l.key === k ? { ...l, quantity: l.quantity + quantity } : l)) : [...ls, { key: k, item, quantity, chosen, labels: o.labels, unit: item.price + o.extra, frequency }]; });
    return null;
  };
  const switchTo = (d: any | null) => { setDrop(d); setLines([]); setQuote(null); };

  const checkout = async () => {
    if (!session.get()) return setAuth({ ...auth, step: "email" });
    if (!slot) return;
    setBusy(true); setError(null);
    try {
      const online = !!(await stripeKey()) && b.acceptsOnlinePayment;
      let order: any = null, windowLabel: string | null = null;
      if (items.length) {
        const r = await api("POST", `/public/me/businesses/${slug}/orders`, { date: slot.date, windowId: slot.windowId, fulfillment, address: fulfillment === "delivery" ? address : undefined, tip, items, dropId: drop?.id, notes: notes || undefined, phone: phone || undefined, payOnline: online });
        order = r.appointment; windowLabel = r.window;
        if (r.payment?.clientSecret) setPay({ secret: r.payment.clientSecret, amount: r.payment.amount });
      }
      let plans = 0;
      for (const l of lines.filter((x) => x.frequency)) {
        await api("POST", `/public/me/businesses/${slug}/pickup-plans`, { serviceId: l.item.id, quantity: l.quantity, chosen: l.chosen, windowId: slot.windowId, frequency: l.frequency, startDate: slot.date, phone: phone || undefined });
        plans++;
      }
      setDone({ order, plans, window: windowLabel ?? slot.label });
    } catch (e) {
      if (e instanceof ApiError && e.code === "agreement_required") {
        const [all, mine] = await Promise.all([api("GET", `/public/businesses/${slug}/agreements`), api("GET", `/public/me/businesses/${slug}/agreements?careType=event`)]);
        setSign(all.agreements.filter((a: any) => mine.missing.some((m: any) => m.id === a.id)));
      } else setError(errMsg(e));
    } finally { setBusy(false); }
  };
  const signIn = async () => {
    setBusy(true); setError(null);
    try {
      if (auth.step === "email") { const r = await api("POST", "/auth/start", { email: auth.email.trim() }); setAuth({ ...auth, step: "code", dev: r.devCode }); setBusy(false); }
      else { const r = await api("POST", "/auth/verify", { email: auth.email.trim(), code: auth.code }); session.set(r.token); setAuth({ ...auth, step: "idle" }); setBusy(false); await checkout(); }
    } catch (e) { setError(errMsg(e)); setBusy(false); }
  };

  if (!menu) return <main className="grid min-h-dvh place-items-center text-muted">{error ?? "Loading…"}</main>;

  if (done) return (
    <main className="mx-auto max-w-lg space-y-5 p-6 py-14">
      <span className="grid size-14 place-items-center rounded-full bg-ink text-white"><Check size={26} /></span>
      <h1 className="font-display text-3xl font-bold">{done.order?.status === "requested" ? "Order sent." : "Order placed!"}</h1>
      {done.order && <p className="text-muted">{b.name} · ref {done.order.ref} · {longDate(done.order.checkIn)}, {done.window} · {money(done.order.subtotal)}</p>}
      {done.plans > 0 && <p className="rounded-2xl bg-white p-4">Your weekly pickup is set up. Each pickup shows up as an order; we&apos;ll text before each one.</p>}
      {pay && !paid && <Card className="space-y-3 p-5"><p className="font-semibold">Pay {money(pay.amount)}</p><StripePay clientSecret={pay.secret} mode="payment" label={`Pay ${money(pay.amount)}`} onDone={async () => { await api("POST", `/public/me/bookings/${done.order.id}/payment-confirmed`, {}).catch(() => null); setPaid(true); }} /></Card>}
      {paid && <p className="flex items-center gap-2 font-semibold text-success"><Check size={18} /> Paid.</p>}
      <p className="text-sm text-muted">We&apos;ll text you when it&apos;s ready.</p>
    </main>
  );

  return (
    <main className="mx-auto max-w-6xl p-5 pb-28 sm:p-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4"><div className="grid size-14 place-items-center rounded-2xl bg-ink text-white"><Cake /></div><div><h1 className="font-display text-2xl font-bold">{b.name}</h1><p className="text-sm text-muted">Order ahead{b.city ? ` · ${b.city}` : ""}</p></div></div>
        <a href={`/s/${slug}/quote`} className="text-sm font-semibold underline">Custom cake? Request a quote</a>
      </header>

      {dropsList.length > 0 && (
        <div className="mt-6 flex flex-wrap gap-2">
          <button onClick={() => switchTo(null)} className={clsx("h-10 rounded-full px-4 text-sm font-semibold", !drop ? "bg-ink text-white" : "border border-line bg-white")}>Menu</button>
          {dropsList.map((d) => <button key={d.id} onClick={() => switchTo(d)} className={clsx("h-10 rounded-full px-4 text-sm font-semibold", drop?.id === d.id ? "bg-ink text-white" : "border border-line bg-white")}>{d.name}{d.state === "upcoming" ? ` · opens in ${until(d.opensAt)}` : d.state === "open" ? ` · closes in ${until(d.closesAt)}` : " · closed"}</button>)}
        </div>
      )}

      {drop && (
        <Card className="mt-4 space-y-2 p-5">
          <p className="font-display text-xl font-bold">{drop.name}</p>
          {drop.description && <p className="text-muted">{drop.description}</p>}
          <p className="flex items-center gap-2 text-sm"><Clock size={15} /> {drop.state === "upcoming" ? `Orders open ${new Date(drop.opensAt).toLocaleString()}` : drop.state === "open" ? `Orders close ${new Date(drop.closesAt).toLocaleString()}` : "Orders are closed"} · pickup {longDate(drop.pickupDate)}{drop.perCustomer ? ` · up to ${drop.perCustomer} per person` : ""}</p>
          {drop.state === "upcoming" && <Alerts slug={slug} />}
        </Card>
      )}
      {!drop && <div className="mt-6"><Alerts slug={slug} compact /></div>}

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_360px]">
        <div className="space-y-8">
          {groups.map(([cat, list]) => (
            <section key={cat}>
              <h2 className="mb-3 font-display text-xl font-bold">{cat}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {list.map((i) => {
                  const soldOut = i.left === 0;
                  return (
                    <Card key={i.id} className={clsx("overflow-hidden", soldOut && "opacity-70")}>
                      {i.photoUrl ? <img src={i.photoUrl} alt="" className="aspect-[16/10] w-full object-cover" /> : <div className="grid aspect-[16/10] w-full place-items-center bg-tint text-muted"><Cake size={30} /></div>}
                      <div className="space-y-2 p-4">
                        <div className="flex justify-between gap-3"><p className="font-semibold">{i.name}</p><p className="whitespace-nowrap font-semibold">{i.options?.length ? <span className="text-xs font-normal text-muted">from </span> : null}{money(i.price)}</p></div>
                        <p className="text-sm text-muted">{i.description}</p>
                        {i.contains && <p className="text-xs text-muted">{i.contains}</p>}
                        {i.left != null && <p className="text-xs font-medium">{soldOut ? "Sold out" : `${i.left} left`}</p>}
                        <div className="flex justify-end gap-2 pt-1">
                          {i.customQuote ? <a href={`/s/${slug}/quote`} className="inline-flex h-9 items-center rounded-full border border-line px-4 text-sm font-semibold">Request a quote</a>
                            : soldOut ? <Waitlist slug={slug} dropId={drop?.id} serviceId={i.id} />
                            : <Button size="sm" variant="secondary" disabled={!!drop && !dropOpen} onClick={() => setPicking(i)}>{drop && !dropOpen ? "Not open yet" : "Add"}</Button>}
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Card className="space-y-4 p-5 text-sm">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold"><ShoppingBag size={18} /> Your order</h2>
            {!lines.length && <p className="text-muted">Add something from the menu.</p>}
            {lines.map((l) => (
              <div key={l.key} className="space-y-1">
                <div className="flex justify-between gap-3"><span className="font-semibold">{l.item.name}</span><span>{money(l.unit * l.quantity)}{l.frequency ? <span className="text-muted"> /{l.frequency === "weekly" ? "wk" : "2 wk"}</span> : null}</span></div>
                {l.labels.length > 0 && <p className="text-xs text-muted">{l.labels.join(" · ")}</p>}
                {l.frequency && <p className="text-xs font-medium">Every {l.frequency === "weekly" ? "week" : "other week"} from your first pickup</p>}
                <div className="flex items-center gap-2">
                  <button aria-label="Less" onClick={() => setLines(lines.map((x) => (x.key === l.key ? { ...x, quantity: x.quantity - 1 } : x)).filter((x) => x.quantity > 0))} className="grid size-7 place-items-center rounded-full border border-line"><Minus size={12} /></button>
                  <span className="w-5 text-center">{l.quantity}</span>
                  <button aria-label="More" onClick={() => setLines(lines.map((x) => (x.key === l.key ? { ...x, quantity: x.quantity + 1 } : x)))} className="grid size-7 place-items-center rounded-full border border-line"><Plus size={12} /></button>
                </div>
              </div>
            ))}
            {lines.length > 0 && <>
              {menu.terms.deliveryEnabled && !drop && (
                <div className="flex gap-2">{(["pickup", "delivery"] as const).map((f) => <button key={f} onClick={() => setFulfillment(f)} className={clsx("h-9 flex-1 rounded-full text-sm font-semibold capitalize", fulfillment === f ? "bg-ink text-white" : "border border-line")}>{f}</button>)}</div>
              )}
              <div>
                <p className="mb-2 font-medium">{fulfillment === "delivery" ? "Delivery time" : "Pickup time"}</p>
                {!byDate.length && <p className="text-muted">No times available right now.</p>}
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {byDate.map(([date, ss]) => (
                    <div key={date}><p className="text-xs font-semibold text-muted">{longDate(date)}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">{ss.map((s) => (
                        <button key={s.windowId} disabled={!s.open} onClick={() => setSlot(s)} className={clsx("rounded-xl border px-3 py-1.5 text-left text-xs", slot?.windowId === s.windowId && slot.date === s.date ? "border-ink bg-ink text-white" : "border-line bg-white", !s.open && "opacity-40")}>
                          {s.label}{!s.open ? ` · ${WHY[s.reason ?? ""] ?? "Unavailable"}` : s.left != null ? ` · ${s.left} left` : ""}
                        </button>
                      ))}</div>
                    </div>
                  ))}
                </div>
              </div>
              {fulfillment === "delivery" && <Field label="Delivery address"><Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="123 Oak St, City, ZIP" /></Field>}
              <Field label="Mobile number" hint="We text you when it's ready."><Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
              <Field label="Notes (allergies, inscription…)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
              {menu.terms.tipsEnabled && oneTime.length > 0 && <div><p className="mb-1.5 font-medium">Tip</p><div className="flex gap-1.5">{[0, 10, 15, 20].map((p) => <button key={p} onClick={() => setTipPct(p)} className={clsx("h-8 flex-1 rounded-full text-xs font-semibold", tipPct === p ? "bg-ink text-white" : "border border-line")}>{p ? `${p}%` : "None"}</button>)}</div></div>}
              {quote && (
                <div className="space-y-1 border-t border-line pt-3">
                  <Row k="Items" v={money(quote.subtotal)} />
                  {quote.delivery > 0 && <Row k={`Delivery${quote.miles != null ? ` (${quote.miles} mi)` : ""}`} v={money(quote.delivery)} />}
                  {quote.serviceFee > 0 && <Row k="Service fee" v={money(quote.serviceFee)} />}
                  {quote.tax > 0 && <Row k={`Tax (${quote.taxPct}%)`} v={money(quote.tax)} />}
                  {quote.tip > 0 && <Row k="Tip" v={money(quote.tip)} />}
                  <div className="flex justify-between pt-1 text-base font-semibold"><span>Total</span><span>{money(quote.total)}</span></div>
                  {quote.deposit < quote.total && <p className="text-muted">{money(quote.deposit)} now, the rest at pickup.</p>}
                </div>
              )}
              {!oneTime.length && slot && <p className="text-muted">Weekly pickups are charged before each pickup.</p>}
              <ErrorText error={error} />
              {sign?.length ? (
                <div className="space-y-2 rounded-xl bg-canvas p-3">
                  <p className="font-semibold">Please review and sign</p>
                  {sign.map((a) => <details key={a.id} className="rounded-lg bg-white p-2"><summary className="cursor-pointer font-medium">{a.title}</summary><p className="mt-2 whitespace-pre-wrap text-muted">{a.body}</p></details>)}
                  <Input aria-label="Type your full name to sign" value={signedName} onChange={(e) => setSignedName(e.target.value)} placeholder="Type your full name to sign" />
                  <Button className="w-full" disabled={signedName.trim().length < 2} onClick={async () => { try { for (const a of sign) await api("POST", `/public/me/businesses/${slug}/agreements/${a.id}/sign`, { signedName: signedName.trim() }); setSign(null); await checkout(); } catch (e) { setError(errMsg(e)); } }}>Sign and order</Button>
                </div>
              ) : auth.step !== "idle" ? (
                <div className="space-y-2">
                  {auth.step === "email" ? <Field label="Your email"><Input type="email" autoComplete="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} /></Field>
                    : <Field label={`Code we emailed to ${auth.email}${auth.dev ? ` (dev: ${auth.dev})` : ""}`}><Input inputMode="numeric" autoComplete="one-time-code" value={auth.code} onChange={(e) => setAuth({ ...auth, code: e.target.value.replace(/\D/g, "") })} /></Field>}
                  <Button className="w-full" disabled={busy} onClick={signIn}>{auth.step === "email" ? "Send code" : "Sign in and order"}</Button>
                </div>
              ) : <Button className="w-full" disabled={busy || !slot || (oneTime.length > 0 && !quote)} onClick={checkout}>{busy ? "Placing order…" : quote ? `Place order · ${money(quote.deposit)}` : slot ? "Place order" : "Pick a time"}</Button>}
            </>}
          </Card>
        </aside>
      </div>
      {picking && <Picker item={picking} canRepeat={!drop && picking.subscribable} onClose={() => setPicking(null)} onAdd={(c, q, f) => { const e = addLine(picking, c, q, f); if (!e) setPicking(null); return e; }} />}
    </main>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between text-muted"><span>{k}</span><span>{v}</span></div>;

/** Option picker: one choice per group (or several for multi), live price, blocked combinations explained. */
function Picker({ item, canRepeat, onClose, onAdd }: { item: Item; canRepeat: boolean; onClose: () => void; onAdd: (c: Chosen, q: number, f?: "weekly" | "biweekly") => string | null }) {
  const [chosen, setChosen] = useState<Chosen>(() => Object.fromEntries((item.options ?? []).filter((g) => g.required && !g.multi).map((g) => [g.key, g.choices[0]!.key])));
  const [qty, setQty] = useState(1);
  const [freq, setFreq] = useState<"" | "weekly" | "biweekly">("");
  const [err, setErr] = useState<string | null>(null);
  const o = priceOptions(item.options ?? [], item.rules ?? [], chosen);
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/40 sm:place-items-center" onClick={onClose}>
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-6 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4"><div><p className="font-display text-xl font-bold">{item.name}</p><p className="text-sm text-muted">{item.description}</p></div><button aria-label="Close" onClick={onClose}><X /></button></div>
        {item.ingredients && <p className="mt-2 text-xs text-muted">Ingredients: {item.ingredients}. {item.contains}</p>}
        <div className="mt-5 space-y-5">
          {(item.options ?? []).map((g) => (
            <fieldset key={g.key}><legend className="mb-2 text-sm font-semibold">{g.name}{g.required ? "" : " (optional)"}</legend>
              <div className="flex flex-wrap gap-2">{g.choices.map((c) => {
                const cur = chosen[g.key];
                const on = Array.isArray(cur) ? cur.includes(c.key) : cur === c.key;
                const toggle = () => setChosen({ ...chosen, [g.key]: g.multi ? (on ? (cur as string[]).filter((x) => x !== c.key) : [...((cur as string[]) ?? []), c.key]) : on && !g.required ? "" : c.key });
                return <button key={c.key} type="button" onClick={toggle} className={clsx("rounded-xl border px-3 py-2 text-left text-sm", on ? "border-ink bg-ink text-white" : "border-line")}>{c.label}{c.price ? <span className={on ? "text-white/70" : "text-muted"}> {c.price > 0 ? "+" : "−"}{money(Math.abs(c.price))}</span> : null}</button>;
              })}</div>
            </fieldset>
          ))}
          {canRepeat && (
            <fieldset><legend className="mb-2 text-sm font-semibold">How often</legend>
              <div className="flex gap-2">{([["", "Just once"], ["weekly", "Every week"], ["biweekly", "Every other week"]] as const).map(([v, l]) => <button key={v} type="button" onClick={() => setFreq(v)} className={clsx("h-9 flex-1 rounded-full text-sm font-semibold", freq === v ? "bg-ink text-white" : "border border-line")}>{l}</button>)}</div>
            </fieldset>
          )}
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-3"><button aria-label="Fewer" onClick={() => setQty(Math.max(1, qty - 1))} className="grid size-9 place-items-center rounded-full border border-line"><Minus size={14} /></button><span className="w-6 text-center text-lg font-semibold">{qty}</span><button aria-label="More" onClick={() => setQty(qty + 1)} className="grid size-9 place-items-center rounded-full border border-line"><Plus size={14} /></button></span>
            <span className="text-lg font-semibold">{o.ok ? money((item.price + o.extra) * qty) : ""}</span>
          </div>
          {(err || !o.ok) && <p className="text-sm text-danger">{err ?? (!o.ok ? o.error : "")}</p>}
          <Button className="w-full" disabled={!o.ok} onClick={() => setErr(onAdd(chosen, qty, freq || undefined))}>Add to order</Button>
        </div>
      </div>
    </div>
  );
}

/** "Text me when orders open." */
function Waitlist({ slug, dropId, serviceId }: { slug: string; dropId?: string; serviceId: string }) {
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!dropId) return <span className="text-sm text-muted">Sold out</span>;
  if (ok) return <span className="text-sm font-semibold text-success">On the waitlist</span>;
  return (
    <span className="flex flex-col items-end gap-1">
      <Button size="sm" variant="secondary" onClick={async () => { if (!session.get()) { setErr("Sign in at checkout first, then join."); return; } try { await api("POST", `/public/me/businesses/${slug}/drops/${dropId}/waitlist`, { serviceId }); setOk(true); } catch (e) { setErr(errMsg(e)); } }}>Join waitlist</Button>
      {err && <span className="text-xs text-danger">{err}</span>}
    </span>
  );
}
