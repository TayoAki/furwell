"use client";
import { Check } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

const n = (x: number | null) => (x === null ? "Unlimited" : x.toLocaleString());

/** Current plan, this month's usage, and the three tiers side by side. */
export function PlanPanel() {
  const { business, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const data = useApi(`${b}/billing/plan`);
  const params = useSearchParams();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = data.data;
  const choose = async (tier: string) => {
    setBusy(tier); setError(null);
    try {
      const r = await api("POST", `${b}/billing/subscribe`, { tier });
      if (r.plan) { await Promise.all([data.reload(), reload()]); } else window.location.assign(r.url);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  const buyPack = async (pack: string) => {
    setBusy(pack); setError(null);
    try {
      const r = await api("POST", `${b}/billing/packs`, { pack });
      if (r.credited) await data.reload(); else window.location.assign(r.url);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  const portal = async () => { try { window.location.assign((await api("POST", `${b}/billing/portal`, {})).url); } catch (e) { setError(errMsg(e)); } };
  if (!d) return <Card className="p-5 text-sm text-muted lg:col-span-2">Loading your plan…</Card>;
  const current = d.tier;
  return (
    <Card className="space-y-5 p-5 lg:col-span-2" id="plan">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Plan</h2>
          <p className="text-sm text-muted">
            {d.plan.key === "trial" ? `Free trial with every Pro feature${d.trialEndsAt ? `, until ${new Date(d.trialEndsAt).toLocaleDateString("en-US", { month: "long", day: "numeric" })}` : ""}. Pick a plan to keep going.` : `You're on ${d.plan.name}.`}
            {d.subscriptionStatus === "past_due" && " Your last payment didn't go through; update your card to keep your plan."}
          </p>
        </div>
        {d.canManage && <Button size="sm" variant="secondary" onClick={portal}>Billing and invoices</Button>}
      </div>
      {(params.get("subscribed") || params.get("plan")) && <p className="text-sm text-success">Plan updated. Thanks!</p>}
      <ErrorText error={error} />
      <div className="grid gap-3 sm:grid-cols-3">
        {d.usage.map((u: any) => {
          const pct = u.limit ? Math.min(100, Math.round((u.used / u.limit) * 100)) : 0;
          return (
            <div key={u.meter} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex items-baseline justify-between gap-2"><span className="text-muted">{u.label}{u.meter !== "staff" ? " this month" : ""}</span><span className="font-semibold tabular-nums">{u.used.toLocaleString()} / {n(u.limit)}</span></div>
              {u.limit !== null && <div className="mt-2 h-1.5 rounded-full bg-tint"><div className={`h-1.5 rounded-full ${pct >= 100 && !u.extra ? "bg-danger" : pct >= 80 ? "bg-warning" : "bg-ink"}`} style={{ width: `${pct}%` }} /></div>}
              {u.extra > 0 && <p className="mt-1.5 text-xs text-muted">+ {u.extra.toLocaleString()} extra (used after the limit, never expire)</p>}
              {u.meter === "ai" && business.aiProvider?.status === "ok" && <p className="mt-1.5 text-xs text-muted">Running on your own AI key: no limit.</p>}
            </div>
          );
        })}
      </div>
      {d.packs?.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Need more this month?</span>
          {d.packs.map((k: any) => (
            <Button key={k.key} size="sm" variant="secondary" disabled={!!busy} onClick={() => buyPack(k.key)}>{busy === k.key ? "Opening…" : `${k.label} · $${k.price / 100}`}</Button>
          ))}
        </div>
      )}
      {params.get("pack") && <p className="text-sm text-success">Extra usage added. Thanks!</p>}
      <div className="grid gap-3 md:grid-cols-3">
        {d.plans.map((p: any, i: number) => {
          const prev = i > 0 ? new Set(d.plans[i - 1].features.map((f: any) => f.key)) : new Set();
          const isCurrent = current === p.key && d.plan.key !== "trial";
          return (
            <div key={p.key} className={`flex flex-col rounded-xl border p-4 text-sm ${isCurrent ? "border-ink" : "border-line"}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold">{p.name}</p>
                {isCurrent && <Badge tone="dark">Current</Badge>}
              </div>
              <p className="mt-1"><span className="font-display text-3xl font-bold">${p.price / 100}</span><span className="text-muted"> /month</span></p>
              <p className="mt-2 text-muted">{p.blurb}</p>
              <ul className="mt-3 flex-1 space-y-1.5">
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0" /> {n(p.staff)} team member{p.staff === 1 ? "" : "s"}{p.locations > 1 ? `, ${p.locations} locations` : p.locations === null ? ", unlimited locations" : ""}</li>
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0" /> {n(p.limits.sms)} texts and {n(p.limits.ai)} AI messages a month</li>
                {i === 0 && <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0" /> {p.key === "baker" ? "Online ordering, pickup times, payments, reminders, website, customer portal" : "Booking, payments, reminders, website, customer portal, yard billing"}</li>}
                {i > 0 && <li className="text-muted">Everything in {d.plans[i - 1].name}, plus:</li>}
                {p.features.filter((f: any) => !prev.has(f.key)).map((f: any) => <li key={f.key} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0" /> {f.label}</li>)}
              </ul>
              <Button className="mt-4" variant={isCurrent ? "secondary" : "primary"} disabled={isCurrent || !!busy} onClick={() => choose(p.key)}>
                {busy === p.key ? "Opening…" : isCurrent ? "Your plan" : current && d.plan.key !== "trial" && d.plans.findIndex((x: any) => x.key === current) > i ? `Switch to ${p.name}` : `Choose ${p.name}`}
              </Button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
