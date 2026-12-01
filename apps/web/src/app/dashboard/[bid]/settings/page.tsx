"use client";
import { PlanGate } from "@/components/plan-gate";
import { Copy, ExternalLink } from "lucide-react";
import { ConnectedApps, McpAccess } from "@/components/assistant-settings";
import { PlanPanel } from "@/components/plan-panel";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

function SettingsInner() {
  const { business, can, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const billing = useApi(can("billing") ? `${b}/billing/status` : null);
  const params = useSearchParams();
  const [f, setF] = useState({ forwardTo: business.forwardTo ?? "", name: business.name, description: business.description, phone: business.phone ?? "", address: business.address ?? "", city: business.city ?? "", region: business.region ?? "", postalCode: business.postalCode ?? "", listed: business.listed, ...business.settings });
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = typeof window === "undefined" ? "" : `${window.location.origin}/b/${business.slug}`;
  const num = (k: keyof typeof f) => ({ type: "number", value: f[k] as number, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) }) });

  const save = async () => {
    setError(null);
    const { name, description, phone, address, city, region, postalCode, listed, forwardTo, ...settings } = f;
    try {
      await api("PATCH", b, { name, description, phone: phone || null, address: address || null, city: city || null, region: region || null, postalCode: postalCode || null, listed, forwardTo: forwardTo.trim() || null, settings });
      await reload();
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) { setError(errMsg(e)); }
  };
  const go = async (path: string) => { try { window.location.href = (await api("POST", `${b}/billing/${path}`, {})).url; } catch (e) { setError(errMsg(e)); } };

  return (
    <>
      <PageHeader title="Settings" actions={<Button onClick={save}>{saved ? "Saved ✓" : "Save changes"}</Button>} />
      <ErrorText error={error} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-5">
          <h2 className="font-semibold">Business</h2>
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="About" hint="Shown on your booking page"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            <Field label="City"><Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
          </div>
          <Field label="Address"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <PhoneNumber forwardTo={f.forwardTo} setForwardTo={(v) => setF({ ...f, forwardTo: v })} fallback={f.phone} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="State"><Input value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} placeholder="NY" /></Field>
            <Field label="ZIP"><Input value={f.postalCode} onChange={(e) => setF({ ...f, postalCode: e.target.value })} /></Field>
          </div>
        </Card>
        <Card className="space-y-4 p-5">
          <h2 className="font-semibold">Online booking</h2>
          <div className="flex items-center gap-2 rounded-lg bg-tint p-3 text-sm">
            <span className="min-w-0 flex-1 truncate">{link}</span>
            <button aria-label="Copy link" onClick={() => navigator.clipboard.writeText(link)}><Copy size={16} /></button>
            <a aria-label="Open booking page" href={link} target="_blank" rel="noreferrer"><ExternalLink size={16} /></a>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.listed} onChange={(e) => setF({ ...f, listed: e.target.checked })} /> Show my business in the Furwell marketplace</label>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Minimum notice (minutes)"><Input {...num("minLeadMin")} /></Field>
            <Field label="Book up to (days ahead)"><Input {...num("maxAdvanceDays")} /></Field>
            <Field label="Late-cancel window (hours)"><Input {...num("cancelWindowHours")} /></Field>
            <Field label="Late-cancel fee (%)"><Input {...num("cancelFeePct")} /></Field>
            <Field label="Deposit (%)" hint="0 = no deposit"><Input {...num("depositPct")} /></Field>
            <Field label="Daycare pets per day"><Input {...num("daycareCapacity")} /></Field>
            <Field label="Retail sales tax (%)"><Input step="0.01" {...num("taxPct")} /></Field>
            <Field label="No-show fee (%)" hint="Charged to the card on file"><Input {...num("noShowFeePct")} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.autoConfirm} onChange={(e) => setF({ ...f, autoConfirm: e.target.checked })} /> Confirm online bookings automatically (otherwise they wait for your approval)</label>
        </Card>
        {can("billing") && <PlanPanel />}
        {can("billing") && (
          <Card className="space-y-4 p-5 lg:col-span-2">
            <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Payments</h2><a href="/setup" className="text-sm text-muted underline">Server setup</a></div>
            {params.get("done") && <p className="text-sm text-success">Stripe setup finished. It can take a minute for payouts to switch on.</p>}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>Card payments:</span>
              {billing.data?.chargesEnabled ? <Badge tone="success">Accepting payments</Badge> : <Badge tone="warning">Not set up</Badge>}
              {!billing.data?.paymentsLive && <Badge>Test mode (no Stripe keys on the server)</Badge>}
              <span className="w-full text-xs text-muted">Card fees are Stripe's rate (2.9% + 30¢ online, 2.7% + 5¢ in person, plus 0.25% for payouts), taken from each payment before it reaches you.</span>
              <Button size="sm" variant="secondary" onClick={() => go("connect")}>{billing.data?.connected ? "Update payout details" : "Set up payouts with Stripe"}</Button>
            </div>
            <Readers />
            <Integrations />
            <ConnectedApps />
            <McpAccess />
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>Plan:</span><Badge>{billing.data?.plan ?? business.plan} · {billing.data?.subscriptionStatus ?? business.subscriptionStatus}</Badge>
              {business.trialEndsAt && <span className="text-muted">Trial ends {new Date(business.trialEndsAt).toLocaleDateString()}</span>}
              <Button size="sm" onClick={() => go("subscribe")}>Subscribe</Button>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}

export default function Settings() {
  return <Suspense><SettingsInner /></Suspense>;
}

/** Stripe Terminal card readers (e.g. BBPOS WisePOS E, Stripe Reader S700) for in-person payments. */
function Readers() {
  const { business } = useBusiness();
  const list = useApi(`/businesses/${business.id}/terminal/readers`);
  const [f, setF] = useState({ registrationCode: "", label: "Front desk" });
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2 text-sm">
      <p>Card readers: {(list.data?.readers ?? []).map((r: any) => `${r.label} (${r.status})`).join(", ") || <span className="text-muted">none</span>}</p>
      <div className="flex flex-wrap gap-2">
        <Input className="h-8 w-48" placeholder="Code shown on the reader" value={f.registrationCode} onChange={(e) => setF({ ...f, registrationCode: e.target.value })} />
        <Input className="h-8 w-40" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
        <Button size="sm" variant="secondary" disabled={!f.registrationCode} onClick={async () => { setError(null); try { await api("POST", `/businesses/${business.id}/terminal/readers`, f); setF({ ...f, registrationCode: "" }); list.reload(); } catch (e) { setError(errMsg(e)); } }}>Add reader</Button>
      </div>
      <ErrorText error={error} />
    </div>
  );
}

/** QuickBooks, Reserve with Google, auto-dispatch, waitlist offers, and the website booking widget. */
function Integrations() {
  const { business, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const qbo = useApi(`${b}/integrations/qbo`);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const web = typeof window === "undefined" ? "" : window.location.origin;
  const snippet = `<script src="${web}/embed.js" data-furwell="${business.slug}" async></script>`;
  const inline = `<div data-furwell-inline="${business.slug}"></div>\n<script src="${web}/embed.js" async></script>`;
  const set = async (settings: Record<string, unknown>) => { setError(null); try { await api("PATCH", b, { settings }); await reload(); } catch (e) { setError(errMsg(e)); } };
  return (
    <div className="space-y-4 border-t border-line pt-4 text-sm">
      <h3 className="font-semibold">Connections</h3>
      <div className="flex flex-wrap items-center gap-3">
        <span>QuickBooks Online{qbo.data?.via === "composio" ? " (through Composio)" : ""}:</span>
        {qbo.data?.connected ? <><Badge tone="success">Connected{qbo.data.syncedThrough ? ` · synced through ${qbo.data.syncedThrough}` : ""}</Badge>
          <Button size="sm" variant="secondary" onClick={async () => { const r = await api("POST", `${b}/integrations/qbo/sync`, {}); setMsg(`Posted ${r.days} day(s) to QuickBooks.`); qbo.reload(); }}>Sync now</Button>
          <Button size="sm" variant="ghost" onClick={async () => { await api("POST", `${b}/integrations/qbo/disconnect`, {}); qbo.reload(); }}>Disconnect</Button></>
        : qbo.data?.available ? <Button size="sm" variant="secondary" onClick={async () => { try { window.location.href = (await api("POST", `${b}/integrations/qbo/connect`, {})).url; } catch (e) { setError(errMsg(e)); } }}>Connect QuickBooks</Button>
        : <span className="text-muted">needs Composio (COMPOSIO_API_KEY with a QuickBooks auth config) on the server</span>}
        {qbo.data?.lastError && <span className="text-danger">Last sync error: {qbo.data.lastError}</span>}
      </div>
      <p className="text-xs text-muted">Each day's paid sales post as one sales receipt: services, retail, tips and tax collected.</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={!!business.settings.googleBooking} onChange={(e) => set({ googleBooking: e.target.checked })} /> List my grooming on Google (Reserve with Google). Shows medium-dog prices; you confirm the pet's size.</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={business.settings.autoDispatch !== false} onChange={(e) => set({ autoDispatch: e.target.checked })} /> Auto-assign “any groomer” bookings and unassigned yard visits to the best fit</label>
      <label className="flex items-center gap-2">Waitlist: customers get <Input type="number" min={5} max={240} className="h-8 w-20" defaultValue={business.settings.waitlistOfferMinutes ?? 15} onBlur={(e) => set({ waitlistOfferMinutes: Number(e.target.value) })} /> minutes to claim an opening</label>
      <div className="space-y-1">
        <p className="font-semibold">Booking widget for your website</p>
        <p className="text-muted">A “Book now” button that opens booking over your site:</p>
        <pre className="overflow-x-auto rounded-lg bg-tint p-3 text-xs">{snippet}</pre>
        <p className="text-muted">Or embed booking right in a page:</p>
        <pre className="overflow-x-auto rounded-lg bg-tint p-3 text-xs">{inline.replace("\\n", "\n")}</pre>
        <Button size="sm" variant="secondary" onClick={() => { navigator.clipboard.writeText(snippet); setMsg("Copied."); }}>Copy button code</Button>
      </div>
      {msg && <p className="text-success">{msg}</p>}
      <ErrorText error={error} />
    </div>
  );
}

/** The business's own number for texts and calls: pick a local one, Furwell buys it and wires it up. */
function PhoneNumber({ forwardTo, setForwardTo, fallback }: { forwardTo: string; setForwardTo: (v: string) => void; fallback: string }) {
  const { business, can, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const info = useApi(`${b}/phone-number`);
  const [area, setArea] = useState("");
  const [found, setFound] = useState<any[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); setError(null); try { await fn(); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); } };
  const num = info.data?.number as string | null | undefined;
  return (
    <div className="space-y-3 rounded-lg border border-line p-3 text-sm">
      <PlanGate feature="ownPhoneNumber" what="A business phone number" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Business phone number</p>
        {num && <Badge tone="success">{num}</Badge>}
      </div>
      <ErrorText error={error} />
      {num ? (
        <p className="text-muted">Texts to clients come from this number and replies land in your inbox. Calls ring the number below; if nobody answers, the caller gets a text.</p>
      ) : info.data && !info.data.available ? (
        <p className="text-muted">Phone numbers switch on once Twilio keys are added on the server.</p>
      ) : (
        <div className="space-y-2">
          <p className="text-muted">Get a local number for texts and calls. About $1.15 a month on your Twilio account.</p>
          <div className="flex items-center gap-2">
            <div className="w-28 shrink-0"><Input className="h-8" inputMode="numeric" maxLength={3} placeholder="Area code" value={area} onChange={(e) => setArea(e.target.value.replace(/\D/g, ""))} /></div>
            <Button size="sm" variant="secondary" className="whitespace-nowrap" disabled={busy === "search"} onClick={() => run("search", async () => setFound((await api("GET", `${b}/phone-number/search${area.length === 3 ? `?areaCode=${area}` : ""}`)).numbers))}>{busy === "search" ? "Searching…" : "Find numbers"}</Button>
          </div>
          {found && !found.length && <p className="text-muted">No numbers there right now. Try a nearby area code.</p>}
          {found && found.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {found.slice(0, 5).map((n) => (
                <li key={n.phoneNumber} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span>{n.friendlyName}{n.locality ? <span className="text-muted"> · {n.locality}, {n.region}</span> : null}</span>
                  {can("billing") && <Button size="sm" disabled={!!busy} onClick={() => run(n.phoneNumber, async () => { await api("POST", `${b}/phone-number`, { phoneNumber: n.phoneNumber }); setFound(null); await Promise.all([info.reload(), reload()]); })}>{busy === n.phoneNumber ? "Setting up…" : "Use this number"}</Button>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Field label="Calls ring" hint="Your cell or shop phone. Save changes to keep it."><Input value={forwardTo} onChange={(e) => setForwardTo(e.target.value)} placeholder={fallback || "Your cell"} /></Field>
      {num && info.data?.owned && can("billing") && (
        <button type="button" className="text-xs text-muted underline" onClick={() => confirm(`Release ${num}? Clients texting it will stop reaching you.`) && run("release", async () => { await api("DELETE", `${b}/phone-number`); await Promise.all([info.reload(), reload()]); })}>Release this number</button>
      )}
    </div>
  );
}
