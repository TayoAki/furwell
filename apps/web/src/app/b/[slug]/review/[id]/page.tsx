"use client";
import { Star } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, Input, Textarea } from "@/components/ui";
import { api, errMsg, session } from "@/lib/api";

/** Review request landing page: quick sign-in by email code, then stars and a few words. */
export default function LeaveReview() {
  const { slug, id } = useParams<{ slug: string; id: string }>();
  const [rating, setRating] = useState(5);
  const [text, setText] = useState("");
  const [auth, setAuth] = useState<{ step: "none" | "email" | "code"; email: string; code: string; dev?: string }>({ step: session.get() ? "none" : "email", email: "", code: "" });
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    try { await api("POST", `/public/me/bookings/${id}/review`, { rating, body: text }); setDone(true); } catch (e) { setError(errMsg(e)); }
  };
  const sign = async () => {
    setError(null);
    try {
      if (auth.step === "email") { const r = await api("POST", "/auth/start", { email: auth.email }); setAuth({ ...auth, step: "code", dev: r.devCode }); }
      else { const r = await api("POST", "/auth/verify", { email: auth.email, code: auth.code }); session.set(r.token); setAuth({ ...auth, step: "none" }); }
    } catch (e) { setError(errMsg(e)); }
  };
  if (done) return <main className="mx-auto max-w-md p-6 py-16 text-center"><h1 className="font-display text-3xl font-bold">Thank you!</h1><a href={`/b/${slug}`} className="mt-6 inline-block underline">Book again</a></main>;
  return (
    <main className="mx-auto max-w-md space-y-4 p-4 py-12">
      <h1 className="font-display text-2xl font-bold">How was your visit?</h1>
      {auth.step !== "none" ? (
        <Card className="space-y-3 p-4 text-sm">
          <p>Sign in with the email you booked with.</p>
          {auth.step === "email" ? <Input type="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} placeholder="you@email.com" /> : <Field label="Code from your email" hint={auth.dev ? `Dev mode: ${auth.dev}` : undefined}><Input inputMode="numeric" value={auth.code} onChange={(e) => setAuth({ ...auth, code: e.target.value })} /></Field>}
          <Button onClick={sign}>{auth.step === "email" ? "Send code" : "Continue"}</Button>
        </Card>
      ) : (
        <Card className="space-y-4 p-4">
          <div className="flex justify-center gap-2">{[1, 2, 3, 4, 5].map((s) => <button key={s} aria-label={`${s} stars`} onClick={() => setRating(s)}><Star size={36} className={s <= rating ? "fill-ink text-ink" : "text-line-strong"} /></button>)}</div>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="What went well? Anything we could do better?" />
          <Button className="w-full" onClick={submit}>Post review</Button>
        </Card>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </main>
  );
}
