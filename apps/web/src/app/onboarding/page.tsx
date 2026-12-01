"use client";
import clsx from "clsx";
import { Building2, Truck, Warehouse, Shovel } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

const KINDS = [
  { value: "mobile", label: "Mobile grooming", icon: Truck, care: ["grooming"] },
  { value: "salon", label: "Grooming salon", icon: Building2, care: ["grooming"] },
  { value: "facility", label: "Boarding & daycare", icon: Warehouse, care: ["boarding", "daycare"] },
  { value: "scooper", label: "Pooper scooper", icon: Shovel, care: ["scoop"] },
  { value: "hybrid", label: "All of it", icon: Building2, care: ["grooming", "boarding", "daycare"] },
] as const;

export default function Onboarding() {
  const router = useRouter();
  const [kind, setKind] = useState<(typeof KINDS)[number]["value"]>("salon");
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [kennels, setKennels] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const care: readonly string[] = KINDS.find((k) => k.value === kind)!.care;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api("POST", "/businesses", {
        name, kind, careTypes: care, city: city || undefined, address: address || undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        lodgingUnits: care.includes("boarding") ? kennels : 0,
      });
      router.replace(`/dashboard/${r.business.id}${r.business.careTypes?.includes("scoop") ? "/website?welcome=1" : ""}`);
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-xl p-6 py-12">
      <h1 className="font-display text-3xl font-bold">Set up your business</h1>
      <p className="mt-2 text-muted">You can change all of this later. We'll add starter services and hours so you can take bookings today.</p>
      <form onSubmit={submit} className="mt-8 space-y-6">
        <div className="grid grid-cols-2 gap-3">
          {KINDS.map((k) => (
            <button type="button" key={k.value} onClick={() => setKind(k.value)} aria-pressed={kind === k.value}
              className={clsx("flex items-center gap-3 rounded-xl border bg-white p-4 text-left text-sm font-semibold", kind === k.value ? "border-2 border-ink" : "border-line")}>
              <k.icon size={20} /> {k.label}
            </button>
          ))}
        </div>
        <Card className="space-y-4 p-5">
          <Field label="Business name"><Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Fetch & Fluff Grooming" /></Field>
          <Field label={kind === "mobile" || kind === "scooper" ? "Where your route starts" : "Address"}><Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="412 Elm Street" /></Field>
          <Field label="City"><Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Brooklyn" /></Field>
          {care.includes("boarding") && <Field label="How many kennels or runs?"><Input type="number" min={1} max={200} value={kennels} onChange={(e) => setKennels(Number(e.target.value))} /></Field>}
        </Card>
        <ErrorText error={error} />
        <Button type="submit" disabled={busy} className="w-full">{busy ? "Setting up…" : "Create my business"}</Button>
      </form>
    </main>
  );
}
