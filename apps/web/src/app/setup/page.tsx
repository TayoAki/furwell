"use client";
import { CheckCircle2, CircleAlert, CircleDashed, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
import { api, errMsg, session } from "@/lib/api";

const ICON = { ready: CheckCircle2, action: CircleAlert, error: XCircle, missing: CircleDashed } as const;
const TONE = { ready: "text-success", action: "text-warning", error: "text-danger", missing: "text-muted" } as const;
const LABEL = { ready: "Ready", action: "One more step", error: "Problem", missing: "Key needed" } as const;

/** Platform setup: which keys are in, what each one switches on, and what's left. Shows no secrets. */
export default function Setup() {
  const router = useRouter();
  const [checks, setChecks] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!session.get()) { router.replace("/login?next=/setup"); return; }
    api("GET", "/setup/status").then((r) => setChecks(r.checks)).catch((e) => setError(errMsg(e)));
  }, [router]);
  const recheck = async () => { setBusy(true); setError(null); try { setChecks((await api("POST", "/setup/run", {})).checks); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); } };
  const ready = checks?.filter((c) => c.state === "ready").length ?? 0;
  return (
    <main className="mx-auto max-w-3xl px-5 py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold">Setup</h1>
          <p className="mt-1 text-muted">Add each key to the Railway <b>api</b> service&apos;s Variables. Furwell does the rest on its next start: Stripe webhooks and plan price, Composio apps, phone number wiring.</p>
        </div>
        <Button variant="secondary" onClick={recheck} disabled={busy}>{busy ? "Checking…" : "Check again"}</Button>
      </div>
      <ErrorText error={error} />
      {checks && <p className="mt-6 text-sm text-muted">{ready} of {checks.length} ready.</p>}
      <div className="mt-3 space-y-3">
        {checks?.map((c) => {
          const Icon = ICON[c.state as keyof typeof ICON];
          return (
            <Card key={c.id} className="flex gap-4 p-5">
              <Icon className={`mt-0.5 shrink-0 ${TONE[c.state as keyof typeof TONE]}`} size={20} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{c.name}</p>
                  <Badge tone={c.state === "ready" ? "success" : c.state === "error" ? "danger" : c.state === "action" ? "warning" : "neutral"}>{LABEL[c.state as keyof typeof LABEL]}</Badge>
                  {c.optional && <span className="text-xs text-muted">optional</span>}
                </div>
                <p className="text-sm text-muted">{c.unlocks}</p>
                {c.detail && <p className="text-sm">{c.detail}</p>}
                <p className="flex flex-wrap gap-1.5 pt-1">{c.keys.map((k: string) => <code key={k} className="rounded bg-tint px-1.5 py-0.5 text-xs">{k}</code>)}</p>
              </div>
            </Card>
          );
        })}
      </div>
    </main>
  );
}
