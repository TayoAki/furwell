"use client";
import { PawPrint } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { api, errMsg, session } from "@/lib/api";

function Login() {
  const router = useRouter();
  const next = useSearchParams().get("next") ?? "/dashboard";
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (step === "email") {
        const r = await api("POST", "/auth/start", { email });
        setDevCode(r.devCode ?? null);
        setStep("code");
      } else {
        const r = await api("POST", "/auth/verify", { email, code });
        session.set(r.token);
        router.replace(next.startsWith("/") ? next : "/dashboard");
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-white p-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5">
        <p className="flex items-center gap-2 font-display text-lg font-extrabold tracking-tight"><span className="grid size-7 place-items-center rounded-lg bg-ink text-white"><PawPrint size={15} aria-hidden /></span>Furwell</p>
        <div>
          <h1 className="font-display text-2xl font-bold">{step === "email" ? "Sign in to Furwell" : "Check your email"}</h1>
          <p className="mt-1 text-sm text-muted">{step === "email" ? "For groomers, salons, boarding and daycare." : `We sent a 6-digit code to ${email}.`}</p>
        </div>
        {step === "email" ? (
          <Field label="Work email"><Input type="email" required autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourbusiness.com" /></Field>
        ) : (
          <Field label="Code" hint={devCode ? `Dev mode: your code is ${devCode}` : undefined}>
            <Input inputMode="numeric" autoComplete="one-time-code" required autoFocus pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" />
          </Field>
        )}
        <ErrorText error={error} />
        <Button type="submit" disabled={busy} className="w-full">{busy ? "…" : step === "email" ? "Continue" : "Sign in"}</Button>
        {step === "code" && <button type="button" className="w-full text-sm text-muted underline" onClick={() => { setStep("email"); setCode(""); }}>Use a different email</button>}
      </form>
    </main>
  );
}

export default function Page() {
  return <Suspense><Login /></Suspense>;
}
