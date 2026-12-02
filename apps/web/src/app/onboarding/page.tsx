"use client";
import clsx from "clsx";
import { Building2, Cake, Car, Droplets, Home, Leaf, PartyPopper, Store, PawPrint, Shovel, Sparkles, Tent, Truck, Warehouse } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { INDUSTRIES, INDUSTRY_KEYS, OPEN_INDUSTRIES, type IndustryKey } from "@furwell/core";
import { Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

const INDUSTRY_ICON: Record<IndustryKey, typeof PawPrint> = { pets: PawPrint, lawn: Leaf, pools: Droplets, cleaning: Sparkles, detailing: Car, rentals: Tent, balloons: PartyPopper, baking: Cake };
const KIND_ICON = { salon: Building2, mobile: Truck, facility: Warehouse, hybrid: Building2, scooper: Shovel, rental: Truck, events: PartyPopper, home_bakery: Home, bakery: Store } as const;
const NAME_HINT: Record<IndustryKey, string> = { pets: "Fetch & Fluff Grooming", lawn: "Green Blades Lawn Care", pools: "Crystal Clear Pools", cleaning: "Spotless Home Cleaning", detailing: "Shine Mobile Detailing", rentals: "Bouncy Castle Party Rentals", balloons: "Pop Art Balloons", baking: "Crumb & Co Bakery" };

export default function OnboardingPage() {
  return <Suspense><Onboarding /></Suspense>;
}

function Onboarding() {
  const router = useRouter();
  // ?industry=lawn from a trade's own landing page skips the first question.
  const preset = useSearchParams().get("industry") as IndustryKey | null;
  const [industry, setIndustry] = useState<IndustryKey>(preset && OPEN_INDUSTRIES.includes(preset) ? preset : "pets");
  const ind = INDUSTRIES[industry];
  const [kind, setKind] = useState<string>(ind.kinds[0]!.kind);
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [kennels, setKennels] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const k = ind.kinds.find((x) => x.kind === kind) ?? ind.kinds[0]!;
  const care: readonly string[] = k.careTypes;
  const pick = (key: IndustryKey) => { setIndustry(key); setKind(INDUSTRIES[key].kinds[0]!.kind); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api("POST", "/businesses", {
        name, industry, kind: k.kind, careTypes: care, city: city || undefined, address: address || undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        lodgingUnits: care.includes("boarding") ? kennels : 0,
      });
      router.replace(`/dashboard/${r.business.id}${r.business.careTypes?.some((x: string) => x === "scoop" || x === "rental" || x === "event") ? "/website?welcome=1" : ""}`);
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-xl p-6 py-12">
      <h1 className="font-display text-3xl font-bold">Set up your business</h1>
      <p className="mt-2 text-muted">You can change all of this later. We&apos;ll add starter services and hours so you can take bookings today.</p>
      <form onSubmit={submit} className="mt-8 space-y-6">
        {!(preset && OPEN_INDUSTRIES.includes(preset)) && (
          <fieldset>
            <legend className="mb-2 text-sm font-medium">What do you do?</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {INDUSTRY_KEYS.map((key) => {
                const Icon = INDUSTRY_ICON[key];
                const soon = !!INDUSTRIES[key].comingSoon;
                return (
                  <button type="button" key={key} disabled={soon} onClick={() => pick(key)} aria-pressed={industry === key}
                    className={clsx("flex items-center gap-3 rounded-xl border bg-white p-4 text-left text-sm font-semibold", industry === key ? "border-2 border-ink" : "border-line", soon && "cursor-not-allowed opacity-60")}>
                    <Icon size={20} className="shrink-0" />
                    <span>{INDUSTRIES[key].name}{soon && <span className="mt-1 block w-fit rounded-full bg-tint px-2 py-0.5 text-xs font-medium text-muted">Coming soon</span>}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        {ind.kinds.length > 1 && (
          <fieldset>
            <legend className="mb-2 text-sm font-medium">What kind of {ind.name.toLowerCase()} business?</legend>
            <div className="grid grid-cols-2 gap-3">
              {ind.kinds.map((x) => {
                const Icon = KIND_ICON[x.kind];
                return (
                  <button type="button" key={x.kind} onClick={() => setKind(x.kind)} aria-pressed={kind === x.kind}
                    className={clsx("flex items-start gap-3 rounded-xl border bg-white p-4 text-left text-sm", kind === x.kind ? "border-2 border-ink" : "border-line")}>
                    <Icon size={20} className="mt-0.5 shrink-0" />
                    <span><span className="block font-semibold">{x.label}</span><span className="text-muted">{x.description}</span></span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        <Card className="space-y-4 p-5">
          <Field label="Business name"><Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder={NAME_HINT[industry]} /></Field>
          <Field label={k.kind === "mobile" || k.kind === "scooper" ? "Where your route starts" : k.kind === "rental" ? "Where you load up (warehouse or home)" : k.kind === "events" ? "Studio or home base" : k.kind === "home_bakery" ? "Your kitchen (for delivery distance and labels)" : "Address"} hint={k.kind === "rental" || k.kind === "events" ? "Delivery fees are worked out from here." : undefined}><Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="412 Elm Street" /></Field>
          <Field label="City"><Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Brooklyn" /></Field>
          {care.includes("boarding") && <Field label="How many kennels or runs?"><Input type="number" min={1} max={200} value={kennels} onChange={(e) => setKennels(Number(e.target.value))} /></Field>}
        </Card>
        <ErrorText error={error} />
        <Button type="submit" disabled={busy} className="w-full">{busy ? "Setting up…" : "Create my business"}</Button>
      </form>
    </main>
  );
}
