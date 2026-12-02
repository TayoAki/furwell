"use client";
import { addDaysIso, industryOf } from "@furwell/core";
import clsx from "clsx";
import { Car, MapPin, PawPrint, Star } from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { api, ApiError, errMsg, session } from "@/lib/api";
import { AskForm, ChatWidget, ReviewsList } from "@/components/booking-extras";
import { RentalBooking } from "./rental";
import { EventBooking } from "./event";
import { BakeryShop } from "./bakery";
import { FREQ_LABEL, money, scoopPrice, timeIn, WEEKDAY_LONG } from "@/lib/format";

const sizeFor = (lb: number) => (lb <= 20 ? "small" : lb <= 50 ? "medium" : lb <= 90 ? "large" : "giant");

function Booking() {
  const { slug } = useParams<{ slug: string }>();
  const via = useSearchParams().get("via") === "marketplace" ? "marketplace" : "booking_link";
  const [page, setPage] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [careType, setCareType] = useState("grooming");
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [pet, setPet] = useState({ name: "", weightLb: "", breed: "", species: "", size: "medium" });
  const [date, setDate] = useState(() => addDaysIso(new Date().toISOString().slice(0, 10), 1));
  const [checkOut, setCheckOut] = useState(() => addDaysIso(new Date().toISOString().slice(0, 10), 3));
  const [slots, setSlots] = useState<any[] | null>(null);
  const [slot, setSlot] = useState<any | null>(null);
  const [auth, setAuth] = useState<{ step: "idle" | "email" | "code"; email: string; code: string; dev?: string }>({ step: "idle", email: "", code: "" });
  const [done, setDone] = useState<any | null>(null);
  const [where, setWhere] = useState({ address: "", gateCode: "", accessNotes: "", phone: "" });
  const [dogs, setDogs] = useState(1);
  const [planId, setPlanId] = useState("");
  const [cov, setCov] = useState<any | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [sign, setSign] = useState<any[] | null>(null);
  const [promo, setPromo] = useState({ code: "", discount: 0, note: "" });
  const [waitlisted, setWaitlisted] = useState(false);
  const embed = useSearchParams().get("embed") === "1";
  // Inside the website widget: tell the parent page our height so the iframe fits.
  useEffect(() => {
    if (!embed || typeof window === "undefined" || window.parent === window) return;
    const post = () => window.parent.postMessage({ type: "furwell:height", height: document.documentElement.scrollHeight }, "*");
    const ro = new ResizeObserver(post);
    ro.observe(document.body);
    post();
    return () => ro.disconnect();
  }, [embed]);
  const [signedName, setSignedName] = useState("");
  const [busy, setBusy] = useState(false);

  // ?service=<id> (from an offer text) opens with that service picked.
  const params = useSearchParams();
  const preset = params.get("service");
  const dateParam = params.get("date");
  useEffect(() => {
    api("GET", `/public/businesses/${slug}`).then((p) => {
      setPage(p);
      const pick = preset ? p.services.find((x: any) => x.id === preset) : null;
      setCareType(pick?.careType ?? p.business.careTypes[0]);
      if (pick && pick.careType !== "scoop") setServiceIds([pick.id]);
    }).catch((e) => setError(errMsg(e)));
  }, [slug, preset]);
  // Pets are sized by weight; other appointment trades (detailing) pick a size and a kind ("SUV").
  const subj = industryOf(page?.business.industry).appointment?.subject ?? null;
  const ind = industryOf(page?.business.industry);
  const size = subj ? pet.size : pet.weightLb ? sizeFor(Number(pet.weightLb)) : "medium";
  const species = pet.species || subj?.species[0]?.value;
  const petName = subj ? pet.breed.trim() || subj.species.find((x) => x.value === species)?.label || "Vehicle" : pet.name.trim();
  const newPet = subj ? { name: petName, breed: pet.breed || undefined, species, size } : { name: pet.name, weightLb: Number(pet.weightLb), breed: pet.breed || undefined };
  const van = page?.business.kind === "mobile" || page?.business.kind === "hybrid";
  const addr = where.address.trim().length >= 6 ? where.address.trim() : "";
  useEffect(() => {
    setSlots(null); setSlot(null); setReason(null);
    if (!page || careType !== "grooming" || !serviceIds.length) return;
    if (page.business.kind === "mobile" && !addr) return;
    const t = setTimeout(() => {
      api("GET", `/public/businesses/${slug}/availability?careType=grooming&date=${date}&serviceIds=${serviceIds.join(",")}&sizes=${size}${addr ? `&address=${encodeURIComponent(addr)}` : ""}`)
        .then((r) => { setSlots(r.slots); setReason(r.reason ?? null); if (r.serviceDays) setCov({ served: r.reason !== "outside_area", weekdays: r.serviceDays }); })
        .catch((e) => setError(errMsg(e)));
    }, addr ? 400 : 0);
    return () => clearTimeout(t);
  }, [page, slug, careType, serviceIds, date, size, addr]);
  // Remember a started booking so the business can nudge if it's not finished.
  useEffect(() => {
    if (!page || !session.get() || (!serviceIds.length && !planId)) return;
    const names = page.services.filter((x: any) => serviceIds.includes(x.id) || x.id === planId).map((x: any) => x.name).join(", ");
    const t = setTimeout(() => api("POST", `/public/me/businesses/${slug}/draft`, { summary: `${names}${pet.name ? ` for ${pet.name}` : ""}` }).catch(() => {}), 1500);
    return () => clearTimeout(t);
  }, [page, slug, serviceIds, planId, pet.name]);
  const joinWaitlist = async () => {
    if (!session.get()) return setAuth({ ...auth, step: "email" });
    setError(null);
    try {
      const mine = (await api("GET", `/public/me/businesses/${slug}/pets`)).pets as any[];
      const existing = mine.find((x) => x.name.toLowerCase() === petName.toLowerCase());
      const petId = existing?.id ?? (await api("POST", `/public/me/businesses/${slug}/pets`, newPet)).pet.id;
      await api("POST", `/public/me/businesses/${slug}/waitlist`, { petIds: [petId], serviceIds, dateFrom: date, dateTo: date, partOfDay: "any" });
      setWaitlisted(true);
    } catch (e) { setError(errMsg(e)); }
  };
  const signAll = async () => {
    setError(null);
    try { for (const a of sign ?? []) await api("POST", `/public/me/businesses/${slug}/agreements/${a.id}/sign`, { signedName }); setSign(null); await book(); } catch (e) { setError(errMsg(e)); }
  };
  const checkArea = async () => {
    setError(null);
    try { setCov(await api("GET", `/public/businesses/${slug}/coverage?address=${encodeURIComponent(addr)}`)); } catch (e) { setError(errMsg(e)); }
  };

  if (!page) return <main className="p-10 text-center text-muted">{error ?? "Loading…"}</main>;
  if (page.business.industry === "baking") return <BakeryShop page={page} dropParam={params.get("drop")} />;
  if (page.business.careTypes.includes("event") && params.get("rentals") !== "1") return <EventBooking page={page} initialDate={dateParam} />;
  if (page.business.careTypes.includes("rental")) return <RentalBooking page={page} initialDate={dateParam} />;
  const b = page.business;
  const svc: any[] = page.services.filter((s: any) => s.careType === careType);
  const total = svc.filter((s) => serviceIds.includes(s.id)).reduce((a, s) => a + s.price[size], 0);
  const plans: any[] = page.services.filter((s: any) => s.careType === "scoop" && s.frequency && !s.isAddon);
  const plan = plans.find((s) => s.id === planId);
  const yard = careType === "scoop";
  const ready = yard
    ? !!(plan && addr && cov?.served !== false)
    : serviceIds.length && (subj ? true : pet.name && pet.weightLb) && (careType !== "grooming" || slot) && (page.business.kind !== "mobile" || careType !== "grooming" || addr);

  const book = async () => {
    if (!session.get()) return setAuth({ ...auth, step: "email" });
    setBusy(true); setError(null);
    try {
      if (yard) {
        const r = await api("POST", `/public/me/businesses/${slug}/plans`, { via, serviceId: planId, dogCount: dogs, address: addr, gateCode: where.gateCode || undefined, accessNotes: where.accessNotes || undefined, phone: where.phone || undefined });
        setDone({ plan: r.plan, firstVisit: r.firstVisit });
        return;
      }
      const r = await api("POST", `/public/me/businesses/${slug}/bookings`, {
        ...(promo.discount ? { promoCode: promo.code } : {}),
        ...(van && addr ? { address: addr, gateCode: where.gateCode || undefined, accessNotes: where.accessNotes || undefined } : {}),
        via, careType, serviceIds, newPets: [newPet],
        ...(careType === "grooming" ? { start: slot.start, staffId: slot.staffId } : careType === "boarding" ? { checkIn: date, checkOut } : { checkIn: date }),
      });
      setDone(r.appointment);
    } catch (e) {
      if (e instanceof ApiError && e.code === "agreement_required") {
        const [all, mine] = await Promise.all([api("GET", `/public/businesses/${slug}/agreements`), api("GET", `/public/me/businesses/${slug}/agreements?careType=${careType}`)]);
        setSign(all.agreements.filter((a: any) => mine.missing.some((m: any) => m.id === a.id)));
      } else setError(errMsg(e));
    } finally { setBusy(false); }
  };
  const signIn = async () => {
    setError(null);
    try {
      if (auth.step === "email") { const r = await api("POST", "/auth/start", { email: auth.email }); setAuth({ ...auth, step: "code", dev: r.devCode }); }
      else { const r = await api("POST", "/auth/verify", { email: auth.email, code: auth.code }); session.set(r.token); setAuth({ ...auth, step: "idle" }); await book(); }
    } catch (e) { setError(errMsg(e)); }
  };

  if (done?.plan) return (
    <main className="mx-auto max-w-lg p-6 py-16 text-center">
      <h1 className="font-display text-3xl font-bold">You're on the schedule!</h1>
      <p className="mt-2 text-muted">{b.name} · {FREQ_LABEL[done.plan.frequency]}{done.plan.weekdays.length ? ` on ${done.plan.weekdays.map((d: number) => WEEKDAY_LONG[d]).join(" & ")}` : ""} · {money(done.plan.pricePerVisit)} per visit</p>
      <p className="mt-4">First visit: <span className="font-semibold">{new Date(`${done.firstVisit}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}</span></p>
      <p className="mt-6 text-sm text-muted">We'll text you when we're on the way and when your yard is done. You can pause or cancel anytime.</p>
    </main>
  );

  if (done) return (
    <main className="mx-auto max-w-lg p-6 py-16 text-center">
      <h1 className="font-display text-3xl font-bold">{done.status === "requested" ? "Request sent!" : "You're booked!"}</h1>
      <p className="mt-2 text-muted">{b.name} · ref {done.ref}. {done.status === "requested" ? "They'll confirm shortly." : "We've emailed your confirmation."}</p>
      <p className="mt-6 text-sm">Manage your bookings in the Furwell app.</p>
    </main>
  );

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-4 py-8">
      <header className="flex gap-4">
        <div className="grid size-16 place-items-center rounded-2xl bg-ink text-white">{subj ? <Car /> : <PawPrint />}</div>
        <div>
          <h1 className="font-display text-2xl font-bold">{b.name}</h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            {b.ratingCount > 0 && <span className="flex items-center gap-1"><Star size={14} className="fill-ink text-ink" />{b.ratingAvg?.toFixed(1)} ({b.ratingCount})</span>}
            {b.city && <span className="flex items-center gap-1"><MapPin size={14} />{b.city}</span>}
          </p>
          {b.description && <p className="mt-2 text-sm">{b.description}</p>}
        </div>
      </header>
      <div className={clsx("flex gap-2", ind.key !== "pets" && b.careTypes.length < 2 && "hidden")}>{b.careTypes.map((ct: string) => <button key={ct} onClick={() => { setCareType(ct); setServiceIds([]); }} className={clsx("h-9 rounded-full px-4 text-sm capitalize", careType === ct ? "bg-ink text-white" : "border border-line bg-white")}>{ind.key !== "pets" ? (ind.careTypes as Record<string, string>)[ct] ?? ct : ct === "scoop" ? "Yard service" : ct}</button>)}</div>
      {(yard || (van && careType === "grooming")) && (
        <Card className="space-y-3 p-4 text-sm">
          <p className="font-semibold">{yard ? "Where's the yard?" : "Where should the van come?"}</p>
          <div className="flex gap-2">
            <Input className="flex-1" placeholder="123 Main St, City, ZIP" value={where.address} onChange={(e) => { setWhere({ ...where, address: e.target.value }); setCov(null); }} />
            {yard && <Button variant="secondary" disabled={!addr} onClick={checkArea}>Check</Button>}
          </div>
          {cov && (cov.served ? <p className="text-success">We service your area on {cov.weekdays.map((d: number) => WEEKDAY_LONG[d]).join(", ")}.</p> : <p className="text-danger">Sorry, {b.name} doesn't service that address yet.</p>)}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Gate code (optional)"><Input value={where.gateCode} onChange={(e) => setWhere({ ...where, gateCode: e.target.value })} /></Field>
            <Field label="Mobile for updates"><Input type="tel" value={where.phone} onChange={(e) => setWhere({ ...where, phone: e.target.value })} /></Field>
          </div>
          <Field label={yard ? "Anything we should know?" : "Parking or access notes"}><Input value={where.accessNotes} onChange={(e) => setWhere({ ...where, accessNotes: e.target.value })} placeholder={yard ? "Side gate; dogs are inside on Tuesdays" : "Park in the driveway"} /></Field>
        </Card>
      )}
      {yard && (
        <>
          {ind.route && ind.key !== "pets" ? (
          <Card className="flex items-center justify-between gap-3 p-4 text-sm">
            <span className="font-semibold">{ind.sizes.question}</span>
            <select aria-label={ind.sizes.label} className="h-10 rounded-lg border border-line bg-white px-3" value={Math.min(dogs, 4)} onChange={(e) => setDogs(Number(e.target.value))}>
              {(["small", "medium", "large", "giant"] as const).map((t, i) => <option key={t} value={i + 1}>{ind.sizes[t]}</option>)}
            </select>
          </Card>
          ) : (
          <Card className="flex items-center justify-between p-4 text-sm">
            <span className="font-semibold">How many dogs?</span>
            <span className="flex items-center gap-3">
              <Button variant="secondary" size="sm" aria-label="Fewer dogs" onClick={() => setDogs(Math.max(1, dogs - 1))}>−</Button>
              <span className="w-6 text-center text-lg font-semibold">{dogs}</span>
              <Button variant="secondary" size="sm" aria-label="More dogs" onClick={() => setDogs(Math.min(20, dogs + 1))}>+</Button>
            </span>
          </Card>
          )}
          <div className="space-y-2">
            {plans.map((s) => (
              <button key={s.id} onClick={() => setPlanId(s.id)} className={clsx("w-full rounded-xl bg-white p-4 text-left text-sm", planId === s.id ? "border-2 border-ink" : "border border-line")}>
                <span className="flex justify-between font-semibold"><span>{s.name}</span><span>{money(scoopPrice(s.price, dogs))}{s.frequency !== "once" ? "/visit" : ""}</span></span>
                <span className="mt-1 block text-muted">{FREQ_LABEL[s.frequency]} · {s.description}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {!yard && <>
      <Card className="grid grid-cols-3 gap-3 p-4 text-sm">
        {subj ? (<>
          <Field label={subj.speciesLabel}><select className="h-10 w-full rounded-lg border border-line bg-white px-3" value={species} onChange={(e) => setPet({ ...pet, species: e.target.value })}>{subj.species.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></Field>
          <Field label={ind.sizes.label}><select className="h-10 w-full rounded-lg border border-line bg-white px-3" value={pet.size} onChange={(e) => setPet({ ...pet, size: e.target.value })}>{(["small", "medium", "large", "giant"] as const).map((t) => <option key={t} value={t}>{ind.sizes[t]}</option>)}</select></Field>
          <Field label={subj.breedLabel}><Input value={pet.breed} onChange={(e) => setPet({ ...pet, breed: e.target.value })} placeholder="Honda CR-V" /></Field>
        </>) : (<>
        <Field label="Your pet's name"><Input value={pet.name} onChange={(e) => setPet({ ...pet, name: e.target.value })} /></Field>
        <Field label="Weight (lb)"><Input inputMode="decimal" value={pet.weightLb} onChange={(e) => setPet({ ...pet, weightLb: e.target.value })} /></Field>
        <Field label="Breed"><Input value={pet.breed} onChange={(e) => setPet({ ...pet, breed: e.target.value })} /></Field>
        </>)}
      </Card>
      <div className="space-y-2">
        {svc.map((s) => (
          <button key={s.id} onClick={() => setServiceIds(serviceIds.includes(s.id) ? serviceIds.filter((x) => x !== s.id) : [...serviceIds, s.id])} className={clsx("w-full rounded-xl bg-white p-4 text-left text-sm", serviceIds.includes(s.id) ? "border-2 border-ink" : "border border-line")}>
            <span className="flex justify-between font-semibold"><span>{s.name}{s.isAddon ? " (add-on)" : ""}</span><span>{money(s.price[size])}{careType === "boarding" ? "/night" : ""}</span></span>
            <span className="mt-1 block text-muted">{s.description}{careType === "grooming" ? ` · ${s.duration[size]} min` : ""}</span>
          </button>
        ))}
      </div>
      <Card className="space-y-3 p-4 text-sm">
        <div className="grid grid-cols-2 gap-3">
          <Field label={careType === "boarding" ? "Drop-off" : "Date"}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          {careType === "boarding" && <Field label="Pick-up"><Input type="date" value={checkOut} min={addDaysIso(date, 1)} onChange={(e) => setCheckOut(e.target.value)} /></Field>}
        </div>
        {careType === "grooming" && serviceIds.length > 0 && (b.kind === "mobile" && !addr ? <p className="text-muted">Add your address above to see times.</p> : slots === null ? <p className="text-muted">Finding times…</p> : slots.length ? (
          <>
            {slots.some((s) => s.efficient) && <p className="text-xs text-muted">★ = the groomer is already nearby</p>}
            <div className="grid grid-cols-4 gap-2">{slots.map((s) => <button key={s.start} onClick={() => setSlot(s)} className={clsx("h-9 rounded-lg", slot?.start === s.start ? "bg-ink text-white" : "border border-line")}>{s.efficient ? "★ " : ""}{timeIn(s.start, b.timezone)}</button>)}</div>
          </>
        ) : <div className="space-y-2"><p className="text-muted">{reason === "outside_area" ? `Sorry, ${b.name} doesn't come out to that address yet.` : reason === "not_service_day" ? `The van is in your area on ${(cov?.weekdays ?? []).map((d: number) => WEEKDAY_LONG[d]).join(", ")}. Pick one of those days.` : "No openings that day. Try another date."}</p>
          {!reason && (waitlisted ? <p className="text-success">You're on the waitlist for {date}. We'll text you if a spot opens.</p> : <Button size="sm" variant="secondary" disabled={!subj && (!pet.name || !pet.weightLb)} onClick={joinWaitlist}>Join the waitlist for this day</Button>)}</div>)}
      </Card>
      </>}
      {auth.step !== "idle" && (
        <Card className="space-y-3 p-4 text-sm">
          <p className="font-semibold">Sign in to finish booking</p>
          {auth.step === "email" ? <Input type="email" placeholder="you@email.com" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} /> : <Field label="Code from your email" hint={auth.dev ? `Dev mode: ${auth.dev}` : undefined}><Input inputMode="numeric" value={auth.code} onChange={(e) => setAuth({ ...auth, code: e.target.value })} /></Field>}
          <Button onClick={signIn}>{auth.step === "email" ? "Send code" : "Sign in & book"}</Button>
        </Card>
      )}
      {sign && (
        <Card className="space-y-3 p-4 text-sm">
          <p className="font-semibold">Before you book, please read and sign:</p>
          {sign.map((a) => <details key={a.id} open className="rounded-lg bg-tint p-3"><summary className="cursor-pointer font-semibold">{a.title}</summary><p className="mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap">{a.body}</p></details>)}
          <Field label="Type your full name to sign"><Input value={signedName} onChange={(e) => setSignedName(e.target.value)} /></Field>
          <Button disabled={signedName.trim().length < 2} onClick={signAll}>Sign and book</Button>
        </Card>
      )}
      <ErrorText error={error} />
      <div className="sticky bottom-0 -mx-4 flex items-center justify-between border-t border-line bg-white p-4">
        <span className="font-semibold">{yard ? (plan ? `${money(scoopPrice(plan.price, dogs))}${plan.frequency !== "once" ? " per visit" : ""}` : "") : total ? `${money(Math.max(0, total - promo.discount))}${careType === "boarding" ? "/night" : ""}${promo.discount ? " after promo" : ""}` : ""}</span>
        <Button disabled={!ready || busy} onClick={book}>{busy ? "Booking…" : yard ? "Start service" : "Book"}</Button>
      </div>
      {!yard && (
        <Card className="flex flex-wrap items-end gap-2 p-4 text-sm">
          <div className="min-w-40 flex-1"><Field label="Promo code"><Input value={promo.code} onChange={(e) => setPromo({ code: e.target.value.toUpperCase(), discount: 0, note: "" })} /></Field></div>
          <Button variant="secondary" disabled={promo.code.length < 2 || !total} onClick={async () => {
            try { const r = await api("GET", `/public/businesses/${slug}/promo?code=${encodeURIComponent(promo.code)}&serviceIds=${serviceIds.join(",")}&subtotal=${total}`); setPromo({ code: r.code, discount: r.discount, note: `−${money(r.discount)}${r.firstVisitOnly ? " (first visit)" : ""}` }); }
            catch (e) { setPromo({ ...promo, discount: 0, note: errMsg(e) }); }
          }}>Apply</Button>
          {promo.note && <p className={promo.discount ? "w-full text-success" : "w-full text-danger"}>{promo.note}</p>}
        </Card>
      )}
      <ReviewsList slug={slug} />
      {!embed && <a href={`/b/${slug}/gift`} className="block text-center text-sm underline">Buy a gift card</a>}
      <AskForm slug={slug} name={b.name} />
      {page.assistant && <ChatWidget slug={slug} name={b.name} />}
    </main>
  );
}

export default function Page() {
  return <Suspense><Booking /></Suspense>;
}
