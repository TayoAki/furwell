"use client";
import clsx from "clsx";
import { ArrowLeft, ArrowRight, Check, Minus, Plus } from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { StripePay } from "@/components/stripe-pay";
import { stripeKey } from "@/lib/public-config";
import { api, ApiError, errMsg, session } from "@/lib/api";
import { FREQ_LABEL, money, scoopPrice, WEEKDAY_LONG } from "@/lib/format";
import { track } from "../analytics";
import { industryOf, type Question } from "@furwell/core";

const PET_STEPS = ["Address", "Dogs", "Plan", "Yard", "You", "Confirm"];
const TIERS = ["small", "medium", "large", "giant"] as const;
const PER_MONTH: Record<string, number> = { weekly: 52 / 12, biweekly: 26 / 12, twice_weekly: 104 / 12, every_4_weeks: 13 / 12, monthly: 1 };
type Yard = { gate: "front" | "side" | "back" | "none"; dogsOut: "no" | "yes" | "sometimes"; areas: ("front" | "back" | "side" | "dog_run")[]; disposal: "haul_away" | "trash_bin" };

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={clsx("flex min-h-12 items-center gap-3 rounded-2xl border px-4 py-3 text-left transition", on ? "border-[var(--brand)] bg-[color-mix(in_srgb,var(--brand)_8%,white)]" : "border-line hover:border-ink/40")}>
      <span className={clsx("grid size-5 shrink-0 place-items-center rounded-full border", on ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-line")}>{on && <Check size={12} />}</span>{children}
    </button>
  );
}

/** Instant-site onboarding for yard service: one question per screen, about two minutes end to end. */
export default function StartService() {
  const { slug } = useParams<{ slug: string }>();
  const zip0 = useSearchParams().get("zip") ?? "";
  const [d, setD] = useState<any | null>(null);
  const [step, setStep] = useState(0);
  const [addr, setAddr] = useState(zip0 ? `, ${zip0}` : "");
  const [cov, setCov] = useState<{ served: boolean; weekdays: number[] } | null>(null);
  const [dogs, setDogs] = useState<string[]>([""]);
  const [planId, setPlanId] = useState<string | null>(null);
  const [yard, setYard] = useState<Yard>({ gate: "back", dogsOut: "no", areas: ["back"], disposal: "trash_bin" });
  const [gateCode, setGateCode] = useState("");
  const [notes, setNotes] = useState("");
  // Other trades: a size tier (sent as 1–4, which prices exactly like dog count) and their own questions.
  const [tier, setTier] = useState(2);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [me, setMe] = useState({ firstName: "", lastName: "", email: "", phone: "", marketing: true });
  const [code, setCode] = useState<{ sent: boolean; value: string; dev?: string }>({ sent: false, value: "" });
  const [sign, setSign] = useState<any[] | null>(null);
  const [signedName, setSignedName] = useState("");
  const [done, setDone] = useState<any | null>(null);
  const [card, setCard] = useState<{ secret: string } | null>(null);
  const [cardSaved, setCardSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api("GET", `/public/sites/${slug}`).then(setD).catch((e) => setError(errMsg(e))); }, [slug]);
  // Funnel: which step each visit reached (1 = address … 6 = confirm).
  useEffect(() => { if (d) track(slug, { type: "step", step: step + 1 }); }, [d, slug, step]);
  const plans: any[] = useMemo(() => (d?.services ?? []).filter((s: any) => s.careType === "scoop" && s.frequency && !s.isAddon), [d]);
  useEffect(() => { if (!planId && plans.length) setPlanId((plans.find((p) => p.frequency === "weekly") ?? plans[0]).id); }, [plans, planId]);
  const plan = plans.find((p) => p.id === planId);
  const ind = industryOf(d?.business.industry);
  const pets = ind.key === "pets" || !ind.route;
  const STEPS = pets ? PET_STEPS : ["Address", ind.route!.unitStep, "Plan", "Details", "You", "Confirm"];
  const n = pets ? dogs.length : tier;
  const tierName = (i: number) => ind.sizes[TIERS[i - 1]!];
  const fmt = (q: Question) => { const v = answers[q.key]; const lab = (x: string) => q.options?.find((o) => o.value === x)?.label ?? x; return Array.isArray(v) ? v.map(lab).join(", ") : v ? lab(v) : ""; };
  const brand = { "--brand": d?.site.brandColor ?? "#2f7d4f" } as React.CSSProperties;

  if (!d) return <main className="grid min-h-dvh place-items-center p-6 text-muted">{error ?? "Loading…"}</main>;
  const b = d.business;
  if (!plans.length) return <main style={brand} className="mx-auto max-w-md p-6 py-20 text-center"><h1 className="font-display text-2xl font-bold">{b.name} isn&apos;t taking online sign-ups yet.</h1>{b.phone && <a className="mt-4 inline-block underline" href={`tel:${b.phone}`}>Call {b.phone}</a>}</main>;

  const next = () => { setError(null); setStep((s) => Math.min(STEPS.length - 1, s + 1)); };
  const back = () => { setError(null); setStep((s) => Math.max(0, s - 1)); };
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); } };

  const submit = () => run(async () => {
    try {
      const r = await api("POST", `/public/me/businesses/${slug}/plans`, {
        serviceId: planId, dogCount: n, address: addr.trim(), gateCode: gateCode || undefined, accessNotes: notes || undefined,
        phone: me.phone || undefined, firstName: me.firstName || undefined, lastName: me.lastName || undefined,
        ...(pets ? { dogNames: dogs.map((x) => x.trim()).filter(Boolean), yard } : { details: answers }), marketingOptIn: me.marketing,
      });
      setDone(r);
      track(slug, { type: "signup" });
      const w = window as unknown as { gtag?: (...a: unknown[]) => void; fbq?: (...a: unknown[]) => void };
      w.gtag?.("event", "sign_up", { method: "website" });
      w.fbq?.("track", "Lead");
      if (b.acceptsOnlinePayment && (await stripeKey())) { const s = await api("POST", `/public/me/businesses/${slug}/card/setup`, {}).catch(() => null); if (s?.clientSecret) setCard({ secret: s.clientSecret }); }
    } catch (e) {
      if (e instanceof ApiError && e.code === "agreement_required") {
        const [all, mine] = await Promise.all([api("GET", `/public/businesses/${slug}/agreements`), api("GET", `/public/me/businesses/${slug}/agreements?careType=scoop`)]);
        setSign(all.agreements.filter((a: any) => mine.missing.some((m: any) => m.id === a.id)));
        return;
      }
      throw e;
    }
  });

  const input = "h-12 w-full rounded-xl border border-line bg-white px-4 text-base outline-none placeholder:text-muted focus:border-ink";

  if (done) {
    const first = done.firstVisit ? new Date(`${done.firstVisit}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }) : null;
    return (
      <main style={brand} className="mx-auto max-w-lg px-5 py-16">
        <span className="grid size-14 place-items-center rounded-full bg-[var(--brand)] text-white"><Check size={28} /></span>
        <h1 className="mt-6 font-display text-4xl font-extrabold tracking-[-0.03em]">You&apos;re on the schedule.</h1>
        <p className="mt-3 text-lg text-muted">{FREQ_LABEL[done.plan.frequency]}{done.plan.weekdays.length ? ` on ${done.plan.weekdays.map((x: number) => WEEKDAY_LONG[x]).join(" & ")}` : ""} · {money(done.plan.pricePerVisit)} per visit</p>
        {first && <p className="mt-6 rounded-2xl bg-canvas p-5 text-lg">First visit: <span className="font-semibold">{first}</span></p>}
        <ul className="mt-6 space-y-2 text-muted">
          <li>We&apos;ll text you when we&apos;re on the way and when your {ind.terms.place} is done.</li>
          <li>You can pause or cancel anytime from the link in our texts or emails.</li>
        </ul>
        {card && !cardSaved && (
          <div className="mt-8 space-y-3 rounded-2xl border border-line p-5">
            <p className="font-semibold">Add a card for automatic billing</p>
            <p className="text-sm text-muted">You&apos;re only charged after each visit. You can do this later too.</p>
            <StripePay clientSecret={card.secret} mode="setup" label="Save card" onDone={() => setCardSaved(true)} />
          </div>
        )}
        {cardSaved && <p className="mt-6 flex items-center gap-2 font-semibold text-success"><Check size={18} /> Card saved.</p>}
        <a href={`/s/${slug}`} className="mt-10 inline-block text-sm underline">Back to {b.name}</a>
      </main>
    );
  }

  return (
    <main style={brand} className="min-h-dvh bg-white">
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 max-w-xl items-center justify-between px-5">
          <a href={`/s/${slug}`} className="font-display text-lg font-extrabold tracking-tight">{b.name}</a>
          <span className="text-sm text-muted">Step {step + 1} of {STEPS.length}</span>
        </div>
        <div className="h-1 bg-line"><div className="h-1 bg-[var(--brand)] transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>
      </header>

      <form className="mx-auto max-w-xl space-y-6 px-5 py-10" onSubmit={(e) => { e.preventDefault(); }}>
        {step === 0 && (<>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">{pets ? "Where\u2019s the yard?" : "What\u2019s the address?"}</h1>
          <label className="block"><span className="mb-2 block text-sm font-medium">Street address</span>
            <input autoFocus autoComplete="street-address" className={input} value={addr} onChange={(e) => { setAddr(e.target.value); setCov(null); }} placeholder="123 Oak St, City, ZIP" />
          </label>
          {cov && !cov.served && <p className="rounded-2xl bg-canvas p-4">{b.name} doesn&apos;t come to that address yet. <a href={`/s/${slug}#top`} className="underline">Leave your details</a> and they&apos;ll let you know.</p>}
          {cov?.served && <p className="flex items-center gap-2 rounded-2xl bg-[color-mix(in_srgb,var(--brand)_10%,white)] p-4 font-semibold"><Check size={18} className="text-[var(--brand)]" /> Great, we come to you{cov.weekdays.length ? ` on ${cov.weekdays.map((w) => WEEKDAY_LONG[w]).join(" and ")}` : ""}.</p>}
        </>)}

        {step === 1 && !pets && (<>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">{ind.sizes.question}</h1>
          <div className="grid gap-2">{[1, 2, 3, 4].map((i) => <Choice key={i} on={tier === i} onClick={() => setTier(i)}>{tierName(i)}</Choice>)}</div>
          <p className="text-sm text-muted">Not sure? Pick the closest. {b.name} will check on the first visit.</p>
        </>)}

        {step === 3 && !pets && (<>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">{ind.route!.intakeTitle}</h1>
          {ind.route!.intake.map((q) => q.type === "text" ? (
            <label key={q.key} className="block"><span className="mb-2 block text-sm font-medium">{q.label} <span className="font-normal text-muted">(optional)</span></span>
              <textarea className={clsx(input, "h-24 py-3")} value={(answers[q.key] as string) ?? ""} placeholder={q.placeholder} onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.value })} /></label>
          ) : (
            <fieldset key={q.key}><legend className="mb-2 text-sm font-medium">{q.label}</legend>
              <div className="grid grid-cols-2 gap-2">{q.options!.map((o) => {
                const cur = answers[q.key];
                const on = q.type === "multi" ? Array.isArray(cur) && cur.includes(o.value) : cur === o.value;
                const toggle = () => setAnswers({ ...answers, [q.key]: q.type === "multi" ? (on ? (cur as string[]).filter((x) => x !== o.value) : [...((cur as string[]) ?? []), o.value]) : o.value });
                return <Choice key={o.value} on={on} onClick={toggle}>{o.label}</Choice>;
              })}</div>
            </fieldset>
          ))}
          <label className="block"><span className="mb-2 block text-sm font-medium">Gate, door or lockbox code <span className="font-normal text-muted">(optional)</span></span><input className={input} value={gateCode} onChange={(e) => setGateCode(e.target.value)} /></label>
        </>)}

        {step === 1 && pets && (<>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">How many dogs?</h1>
          <div className="flex items-center gap-5">
            <button type="button" aria-label="Fewer dogs" disabled={n <= 1} onClick={() => setDogs(dogs.slice(0, -1))} className="grid size-12 place-items-center rounded-full border border-line disabled:opacity-40"><Minus size={18} /></button>
            <span className="w-10 text-center font-display text-4xl font-extrabold" aria-live="polite">{n}</span>
            <button type="button" aria-label="More dogs" disabled={n >= 8} onClick={() => setDogs([...dogs, ""])} className="grid size-12 place-items-center rounded-full border border-line disabled:opacity-40"><Plus size={18} /></button>
          </div>
          <div className="space-y-3">
            <p className="text-sm font-medium">Their names <span className="font-normal text-muted">(optional)</span></p>
            {dogs.map((x, i) => <input key={i} aria-label={`Dog ${i + 1} name`} className={input} value={x} onChange={(e) => setDogs(dogs.map((y, j) => (j === i ? e.target.value : y)))} placeholder={`Dog ${i + 1}`} />)}
          </div>
        </>)}

        {step === 2 && (<>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">How often should we come?</h1>
          <div className="grid gap-3">
            {plans.map((p) => {
              const price = scoopPrice(p.price, n);
              return (
                <Choice key={p.id} on={p.id === planId} onClick={() => setPlanId(p.id)}>
                  <span className="flex flex-1 flex-wrap items-baseline justify-between gap-2"><span><span className="block font-semibold">{p.name}</span><span className="text-sm text-muted">{FREQ_LABEL[p.frequency] ?? p.frequency}</span></span>
                    <span className="text-right"><span className="block text-lg font-semibold">{money(price)}<span className="text-sm font-normal text-muted"> /visit</span></span>{PER_MONTH[p.frequency] && <span className="text-xs text-muted">≈ {money(Math.round(price * PER_MONTH[p.frequency]!))}/mo</span>}</span></span>
                </Choice>
              );
            })}
          </div>
          <p className="text-sm text-muted">Prices are for {pets ? `${n} dog${n > 1 ? "s" : ""}` : tierName(n).toLowerCase()}. No contract; pause or cancel anytime.</p>
        </>)}

        {step === 3 && pets && (<>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">Tell us about the yard</h1>
          <fieldset className="space-y-2"><legend className="mb-2 text-sm font-medium">Where&apos;s the gate?</legend>
            <div className="grid grid-cols-2 gap-2">{(["back", "side", "front", "none"] as const).map((g) => <Choice key={g} on={yard.gate === g} onClick={() => setYard({ ...yard, gate: g })}>{g === "none" ? "No gate" : `${g[0]!.toUpperCase()}${g.slice(1)} of the house`}</Choice>)}</div>
          </fieldset>
          <label className="block"><span className="mb-2 block text-sm font-medium">Gate code or lock combo <span className="font-normal text-muted">(optional)</span></span><input className={input} value={gateCode} onChange={(e) => setGateCode(e.target.value)} autoComplete="off" /></label>
          <fieldset><legend className="mb-2 text-sm font-medium">Will the dogs be out during visits?</legend>
            <div className="grid grid-cols-3 gap-2">{(["no", "sometimes", "yes"] as const).map((v) => <Choice key={v} on={yard.dogsOut === v} onClick={() => setYard({ ...yard, dogsOut: v })}>{{ no: "No", sometimes: "Sometimes", yes: "Yes" }[v]}</Choice>)}</div>
          </fieldset>
          <fieldset><legend className="mb-2 text-sm font-medium">Which areas should we clean?</legend>
            <div className="grid grid-cols-2 gap-2">{(["back", "front", "side", "dog_run"] as const).map((a) => <Choice key={a} on={yard.areas.includes(a)} onClick={() => setYard({ ...yard, areas: yard.areas.includes(a) ? yard.areas.filter((x) => x !== a) : [...yard.areas, a] })}>{{ back: "Back yard", front: "Front yard", side: "Side yard", dog_run: "Dog run" }[a]}</Choice>)}</div>
          </fieldset>
          <fieldset><legend className="mb-2 text-sm font-medium">What should we do with the waste?</legend>
            <div className="grid gap-2 sm:grid-cols-2"><Choice on={yard.disposal === "trash_bin"} onClick={() => setYard({ ...yard, disposal: "trash_bin" })}>Bag it in my trash bin</Choice><Choice on={yard.disposal === "haul_away"} onClick={() => setYard({ ...yard, disposal: "haul_away" })}>Take it away</Choice></div>
          </fieldset>
          <label className="block"><span className="mb-2 block text-sm font-medium">Anything else we should know? <span className="font-normal text-muted">(optional)</span></span><textarea className={clsx(input, "h-24 py-3")} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Blue gate on the left. Watch for the garden bed." /></label>
        </>)}

        {step === 4 && (<>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">{code.sent ? "Check your email" : "Your details"}</h1>
          {!code.sent ? (<>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="mb-2 block text-sm font-medium">First name</span><input autoComplete="given-name" className={input} value={me.firstName} onChange={(e) => setMe({ ...me, firstName: e.target.value })} /></label>
              <label className="block"><span className="mb-2 block text-sm font-medium">Last name</span><input autoComplete="family-name" className={input} value={me.lastName} onChange={(e) => setMe({ ...me, lastName: e.target.value })} /></label>
            </div>
            <label className="block"><span className="mb-2 block text-sm font-medium">Email</span><input type="email" autoComplete="email" className={input} value={me.email} onChange={(e) => setMe({ ...me, email: e.target.value })} disabled={!!session.get()} placeholder={session.get() ? "Signed in" : ""} /></label>
            <label className="block"><span className="mb-2 block text-sm font-medium">Mobile number</span><input type="tel" autoComplete="tel" className={input} value={me.phone} onChange={(e) => setMe({ ...me, phone: e.target.value })} /><span className="mt-1 block text-xs text-muted">For &ldquo;on the way&rdquo; and &ldquo;all done&rdquo; texts. Reply STOP anytime.</span></label>
            <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={me.marketing} onChange={(e) => setMe({ ...me, marketing: e.target.checked })} className="size-4" /> Send me occasional offers from {b.name}</label>
          </>) : (<>
            <p className="text-muted">We sent a 6-digit code to {me.email}.{code.dev ? ` (dev code: ${code.dev})` : ""}</p>
            <input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={clsx(input, "text-center text-2xl tracking-[0.4em]")} value={code.value} onChange={(e) => setCode({ ...code, value: e.target.value.replace(/\D/g, "") })} aria-label="6-digit code" />
          </>)}
        </>)}

        {step === 5 && (<>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">Look good?</h1>
          <dl className="divide-y divide-line rounded-2xl border border-line">
            {(pets ? [["Address", addr], ["Dogs", `${n}${dogs.some((x) => x.trim()) ? ` · ${dogs.map((x) => x.trim()).filter(Boolean).join(", ")}` : ""}`], ["Plan", plan ? `${plan.name} · ${money(scoopPrice(plan.price, n))} per visit` : ""], ["Yard", `${yard.gate === "none" ? "No gate" : `${yard.gate} gate`}${gateCode ? ` (code saved)` : ""} · ${yard.areas.length} area${yard.areas.length === 1 ? "" : "s"} · ${yard.disposal === "haul_away" ? "take it away" : "bag in trash bin"}`], ["Contact", [me.firstName, me.lastName].filter(Boolean).join(" ") + (me.phone ? ` · ${me.phone}` : "")]] : [
              ["Address", addr], [ind.route!.unitStep, tierName(n)], ["Plan", plan ? `${plan.name} · ${money(scoopPrice(plan.price, n))} per visit` : ""],
              ...ind.route!.intake.filter((q) => q.type !== "text" && fmt(q)).map((q) => [q.label.replace(/\?$/, ""), fmt(q)]),
              ["Contact", [me.firstName, me.lastName].filter(Boolean).join(" ") + (me.phone ? ` · ${me.phone}` : "")]]).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-6 px-4 py-3"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>
            ))}
          </dl>
          {sign && sign.length > 0 && (
            <div className="space-y-3 rounded-2xl bg-canvas p-4">
              <p className="font-semibold">Please review and sign</p>
              {sign.map((a) => <details key={a.id} className="rounded-xl bg-white p-3"><summary className="cursor-pointer font-medium">{a.title}</summary><p className="mt-2 whitespace-pre-wrap text-sm text-muted">{a.body}</p></details>)}
              <input aria-label="Type your full name to sign" className={input} value={signedName} onChange={(e) => setSignedName(e.target.value)} placeholder="Type your full name to sign" />
            </div>
          )}
        </>)}

        {error && <p role="alert" className="rounded-xl bg-danger/10 p-3 text-sm text-danger">{error}</p>}

        <div className="flex items-center gap-3 pt-2">
          {step > 0 && <button type="button" onClick={back} className="inline-flex h-12 items-center gap-2 rounded-full border border-line px-5 font-semibold"><ArrowLeft size={16} /> Back</button>}
          <button type="button" disabled={busy || (step === 0 && addr.trim().length < 6) || (step === 2 && !planId) || (step === 3 && pets && !yard.areas.length) || (step === 4 && (!me.firstName.trim() || (!session.get() && !me.email.includes("@")) || (code.sent && code.value.length < 6))) || (step === 5 && !!sign?.length && signedName.trim().length < 3)}
            className="ml-auto inline-flex h-12 items-center gap-2 rounded-full bg-[var(--brand)] px-6 font-semibold text-white disabled:opacity-50"
            onClick={() => {
              if (step === 0) return run(async () => { const r = await api("GET", `/public/businesses/${slug}/coverage?address=${encodeURIComponent(addr.trim())}`); setCov(r); if (r.served) next(); });
              if (step === 4) {
                // Signed in from here on: remember the unfinished sign-up so we can follow up if they stop.
                const draft = () => api("POST", `/public/me/businesses/${slug}/draft`, { summary: pets ? "yard service" : (ind.careTypes.scoop ?? "service").toLowerCase(), resumePath: `/s/${slug}/start` }).catch(() => null);
                if (session.get()) { draft(); return next(); }
                if (!code.sent) return run(async () => { const r = await api("POST", "/auth/start", { email: me.email.trim() }); setCode({ sent: true, value: "", dev: r.devCode }); });
                return run(async () => { const r = await api("POST", "/auth/verify", { email: me.email.trim(), code: code.value }); session.set(r.token); draft(); next(); });
              }
              if (step === 5) {
                if (sign?.length) return run(async () => { for (const a of sign) await api("POST", `/public/me/businesses/${slug}/agreements/${a.id}/sign`, { signedName: signedName.trim() }); setSign(null); await submit(); });
                return submit();
              }
              next();
            }}>
            {busy ? "One moment…" : step === 0 ? "Check address" : step === 4 && !session.get() && !code.sent ? "Send code" : step === 5 ? (sign?.length ? "Sign and start service" : "Start service") : "Continue"} {!busy && <ArrowRight size={16} />}
          </button>
        </div>
      </form>
    </main>
  );
}
