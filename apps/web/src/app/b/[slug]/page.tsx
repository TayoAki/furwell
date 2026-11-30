"use client";
import { addDaysIso } from "@furwell/core";
import clsx from "clsx";
import { MapPin, PawPrint, Star } from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { api, errMsg, session } from "@/lib/api";
import { money, timeIn } from "@/lib/format";

const sizeFor = (lb: number) => (lb <= 20 ? "small" : lb <= 50 ? "medium" : lb <= 90 ? "large" : "giant");

function Booking() {
  const { slug } = useParams<{ slug: string }>();
  const via = useSearchParams().get("via") === "marketplace" ? "marketplace" : "booking_link";
  const [page, setPage] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [careType, setCareType] = useState("grooming");
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [pet, setPet] = useState({ name: "", weightLb: "", breed: "" });
  const [date, setDate] = useState(() => addDaysIso(new Date().toISOString().slice(0, 10), 1));
  const [checkOut, setCheckOut] = useState(() => addDaysIso(new Date().toISOString().slice(0, 10), 3));
  const [slots, setSlots] = useState<any[] | null>(null);
  const [slot, setSlot] = useState<any | null>(null);
  const [auth, setAuth] = useState<{ step: "idle" | "email" | "code"; email: string; code: string; dev?: string }>({ step: "idle", email: "", code: "" });
  const [done, setDone] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api("GET", `/public/businesses/${slug}`).then((p) => { setPage(p); setCareType(p.business.careTypes[0]); }).catch((e) => setError(errMsg(e))); }, [slug]);
  const size = pet.weightLb ? sizeFor(Number(pet.weightLb)) : "medium";
  useEffect(() => {
    setSlots(null); setSlot(null);
    if (!page || careType !== "grooming" || !serviceIds.length) return;
    api("GET", `/public/businesses/${slug}/availability?careType=grooming&date=${date}&serviceIds=${serviceIds.join(",")}&sizes=${size}`).then((r) => setSlots(r.slots)).catch((e) => setError(errMsg(e)));
  }, [page, slug, careType, serviceIds, date, size]);

  if (!page) return <main className="p-10 text-center text-muted">{error ?? "Loading…"}</main>;
  const b = page.business;
  const svc: any[] = page.services.filter((s: any) => s.careType === careType);
  const total = svc.filter((s) => serviceIds.includes(s.id)).reduce((a, s) => a + s.price[size], 0);
  const ready = serviceIds.length && pet.name && pet.weightLb && (careType !== "grooming" || slot);

  const book = async () => {
    if (!session.get()) return setAuth({ ...auth, step: "email" });
    setBusy(true); setError(null);
    try {
      const r = await api("POST", `/public/me/businesses/${slug}/bookings`, {
        via, careType, serviceIds, newPets: [{ name: pet.name, weightLb: Number(pet.weightLb), breed: pet.breed || undefined }],
        ...(careType === "grooming" ? { start: slot.start, staffId: slot.staffId } : careType === "boarding" ? { checkIn: date, checkOut } : { checkIn: date }),
      });
      setDone(r.appointment);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  const signIn = async () => {
    setError(null);
    try {
      if (auth.step === "email") { const r = await api("POST", "/auth/start", { email: auth.email }); setAuth({ ...auth, step: "code", dev: r.devCode }); }
      else { const r = await api("POST", "/auth/verify", { email: auth.email, code: auth.code }); session.set(r.token); setAuth({ ...auth, step: "idle" }); await book(); }
    } catch (e) { setError(errMsg(e)); }
  };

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
        <div className="grid size-16 place-items-center rounded-2xl bg-ink text-white"><PawPrint /></div>
        <div>
          <h1 className="font-display text-2xl font-bold">{b.name}</h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            {b.ratingCount > 0 && <span className="flex items-center gap-1"><Star size={14} className="fill-ink text-ink" />{b.ratingAvg?.toFixed(1)} ({b.ratingCount})</span>}
            {b.city && <span className="flex items-center gap-1"><MapPin size={14} />{b.city}</span>}
          </p>
          {b.description && <p className="mt-2 text-sm">{b.description}</p>}
        </div>
      </header>
      <div className="flex gap-2">{b.careTypes.map((ct: string) => <button key={ct} onClick={() => { setCareType(ct); setServiceIds([]); }} className={clsx("h-9 rounded-full px-4 text-sm capitalize", careType === ct ? "bg-ink text-white" : "border border-line bg-white")}>{ct}</button>)}</div>
      <Card className="grid grid-cols-3 gap-3 p-4 text-sm">
        <Field label="Your pet's name"><Input value={pet.name} onChange={(e) => setPet({ ...pet, name: e.target.value })} /></Field>
        <Field label="Weight (lb)"><Input inputMode="decimal" value={pet.weightLb} onChange={(e) => setPet({ ...pet, weightLb: e.target.value })} /></Field>
        <Field label="Breed"><Input value={pet.breed} onChange={(e) => setPet({ ...pet, breed: e.target.value })} /></Field>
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
        {careType === "grooming" && serviceIds.length > 0 && (slots === null ? <p className="text-muted">Finding times…</p> : slots.length ? (
          <div className="grid grid-cols-4 gap-2">{slots.map((s) => <button key={s.start} onClick={() => setSlot(s)} className={clsx("h-9 rounded-lg", slot?.start === s.start ? "bg-ink text-white" : "border border-line")}>{timeIn(s.start, b.timezone)}</button>)}</div>
        ) : <p className="text-muted">No openings that day. Try another date.</p>)}
      </Card>
      {auth.step !== "idle" && (
        <Card className="space-y-3 p-4 text-sm">
          <p className="font-semibold">Sign in to finish booking</p>
          {auth.step === "email" ? <Input type="email" placeholder="you@email.com" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} /> : <Field label="Code from your email" hint={auth.dev ? `Dev mode: ${auth.dev}` : undefined}><Input inputMode="numeric" value={auth.code} onChange={(e) => setAuth({ ...auth, code: e.target.value })} /></Field>}
          <Button onClick={signIn}>{auth.step === "email" ? "Send code" : "Sign in & book"}</Button>
        </Card>
      )}
      <ErrorText error={error} />
      <div className="sticky bottom-0 -mx-4 flex items-center justify-between border-t border-line bg-white p-4">
        <span className="font-semibold">{total ? `${money(total)}${careType === "boarding" ? "/night" : ""}` : ""}</span>
        <Button disabled={!ready || busy} onClick={book}>{busy ? "Booking…" : "Book"}</Button>
      </div>
    </main>
  );
}

export default function Page() {
  return <Suspense><Booking /></Suspense>;
}
