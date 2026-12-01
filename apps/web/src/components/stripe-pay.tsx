"use client";
import { loadStripe, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { useEffect, useRef, useState } from "react";
import { Button, ErrorText } from "@/components/ui";
import { useStripeKey } from "@/lib/public-config";

let stripePromise: Promise<Stripe | null> | null = null;

/** Stripe Payment Element for a PaymentIntent ("payment") or SetupIntent ("setup", saving a card). */
export function StripePay({ clientSecret, mode, label, onDone }: { clientSecret: string; mode: "payment" | "setup"; label: string; onDone: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [stripe, setStripe] = useState<Stripe | null>(null);
  const [elements, setElements] = useState<StripeElements | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const KEY = useStripeKey();
  useEffect(() => {
    if (!KEY) return;
    stripePromise ??= loadStripe(KEY);
    let dead = false;
    stripePromise.then((s) => {
      if (!s || dead || !el.current) return;
      const els = s.elements({ clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: "#111111", borderRadius: "8px" } } });
      els.create("payment").mount(el.current);
      setStripe(s); setElements(els);
    });
    return () => { dead = true; };
  }, [clientSecret, KEY]);
  if (KEY === undefined) return <p className="text-sm text-muted">Loading card form…</p>;
  if (!KEY) return <p className="rounded-lg bg-tint p-3 text-sm text-muted">Card entry needs STRIPE_PUBLISHABLE_KEY on the server.</p>;
  const go = async () => {
    if (!stripe || !elements) return;
    setBusy(true); setError(null);
    const r = mode === "payment"
      ? await stripe.confirmPayment({ elements, redirect: "if_required", confirmParams: { return_url: window.location.href } })
      : await stripe.confirmSetup({ elements, redirect: "if_required", confirmParams: { return_url: window.location.href } });
    setBusy(false);
    if (r.error) setError(r.error.message ?? "Card error");
    else onDone();
  };
  return (
    <div className="space-y-3">
      <div ref={el} />
      <ErrorText error={error} />
      <Button className="w-full" disabled={busy || !elements} onClick={go}>{busy ? "Processing…" : label}</Button>
    </div>
  );
}
