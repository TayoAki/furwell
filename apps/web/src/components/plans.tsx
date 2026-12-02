"use client";
import { words } from "@/lib/words";
import { useEffect, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { FREQ_LABEL, money, scoopPrice, WEEKDAYS } from "@/lib/format";

/** Yard-service plans list with pause / resume / cancel. */
export function PlanList({ clientId }: { clientId?: string }) {
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/plans${clientId ? `?clientId=${clientId}` : ""}`);
  const team = useApi(`${b}/team`);
  const [error, setError] = useState<string | null>(null);
  const rows: any[] = list.data?.plans ?? [];
  const set = async (id: string, patch: Record<string, unknown>) => {
    setError(null);
    try { await api("PATCH", `${b}/plans/${id}`, patch); list.reload(); } catch (e) { setError(errMsg(e)); }
  };
  if (!rows.length) return <Empty>{clientId ? "No yard plan yet." : "No yard plans yet. Add one from here or a client's page; customers can also sign up on your booking page."}</Empty>;
  return (
    <Card className="divide-y divide-line text-sm">
      <ErrorText error={error ?? list.error} />
      {rows.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="font-semibold">{clientId ? p.service.name : `${p.client.firstName} ${p.client.lastName}`} <Badge tone={p.status === "active" ? "success" : p.status === "paused" ? "warning" : "danger"}>{p.status}</Badge></p>
            <p className="text-muted">
              {!clientId && `${p.service.name} · `}{FREQ_LABEL[p.frequency]}{p.weekdays.length ? ` on ${p.weekdays.map((d: number) => WEEKDAYS[d]).join(" & ")}` : ""} · {words(business.industry).units(p.dogCount)} · {money(p.pricePerVisit)}/visit
              {p.staffId ? ` · ${(team.data?.staff ?? []).find((s: any) => s.id === p.staffId)?.name ?? ""}` : " · unassigned"} · since {p.startDate}
            </p>
            {p.status === "cancelled" && p.cancelReason && <p className="text-xs text-muted">Cancelled: “{p.cancelReason}”</p>}
            {!clientId && p.client.address && <p className="text-xs text-muted">{p.client.address}</p>}
          </div>
          {can("front") && p.status !== "cancelled" && (
            <div className="flex flex-wrap items-center gap-2">
              <Select aria-label="Billing" className="h-8 w-auto text-xs" value={p.billing} onChange={(e) => set(p.id, { billing: e.target.value })}>
                <option value="per_visit">Charge each visit</option>
                <option value="monthly">Charge monthly</option>
                <option value="manual">Bill by hand</option>
              </Select>
              {p.status === "active" ? <Button size="sm" variant="secondary" onClick={() => set(p.id, { status: "paused" })}>Pause</Button> : <Button size="sm" variant="secondary" onClick={() => set(p.id, { status: "active" })}>Resume</Button>}
              <Button size="sm" variant="ghost" onClick={() => confirm("Cancel this plan? Upcoming visits are removed.") && set(p.id, { status: "cancelled" })}>Cancel</Button>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
}

/** New plan: pick client (unless fixed), plan, dogs, optional days and tech. Price follows the service's dog tiers. */
export function PlanModal({ open, onClose, onSaved, client: fixed }: { open: boolean; onClose: () => void; onSaved: () => void; client?: any }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [q, setQ] = useState("");
  const [client, setClient] = useState<any | null>(fixed ?? null);
  const clients = useApi(open && !fixed ? `${b}/clients?q=${encodeURIComponent(q)}&limit=8` : null);
  const services = useApi(open ? `${b}/services` : null);
  const team = useApi(open ? `${b}/team` : null);
  const cov = useApi(open && client ? `${b}/coverage?clientId=${client.id}` : null);
  const [f, setF] = useState({ serviceId: "", dogCount: 1, weekdays: [] as number[], staffId: "", startDate: "" });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setClient(fixed ?? null); setError(null); } }, [open, fixed]);
  const plans: any[] = (services.data?.services ?? []).filter((s: any) => s.careType === "scoop" && s.frequency && s.active);
  const svc = plans.find((s) => s.id === f.serviceId);
  const days: number[] = cov.data?.weekdays ?? [0, 1, 2, 3, 4, 5, 6];
  const save = async () => {
    setError(null);
    try {
      await api("POST", `${b}/plans`, { clientId: client.id, serviceId: f.serviceId, dogCount: f.dogCount, ...(f.weekdays.length ? { weekdays: f.weekdays } : {}), ...(f.staffId ? { staffId: f.staffId } : {}), ...(f.startDate ? { startDate: f.startDate } : {}) });
      onSaved(); onClose();
    } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Modal open={open} onClose={onClose} title="New yard plan" wide>
      <div className="space-y-4 text-sm">
        {!client ? (
          <>
            <Input autoFocus placeholder="Search clients" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="divide-y divide-line rounded-lg border border-line">
              {(clients.data?.clients ?? []).map((c: any) => (
                <button key={c.id} onClick={() => setClient(c)} className="block w-full px-3 py-2 text-left hover:bg-tint"><span className="font-semibold">{c.firstName} {c.lastName}</span> <span className="text-muted">{c.address ?? "no address"}</span></button>
              ))}
            </div>
          </>
        ) : (
          <>
            <p><span className="font-semibold">{client.firstName} {client.lastName}</span> · {client.address ?? <span className="text-warning">no address: add one on their page so it lands on a route</span>}</p>
            {cov.data && !cov.data.served && <p className="text-danger">This address is outside your service areas.</p>}
            {cov.data?.served && <p className="text-muted">You're in their area on {days.map((d) => WEEKDAYS[d]).join(", ")}.</p>}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Plan"><Select value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })}><option value="">Choose…</option>{plans.map((s) => <option key={s.id} value={s.id}>{s.name} ({FREQ_LABEL[s.frequency]})</option>)}</Select></Field>
              {words(business.industry).pets ? <Field label="Dogs"><Input type="number" min={1} max={20} value={f.dogCount} onChange={(e) => setF({ ...f, dogCount: Math.max(1, Number(e.target.value)) })} /></Field>
                : <Field label={words(business.industry).unitsLabel}><select className="h-10 w-full rounded-lg border border-line bg-white px-3" value={f.dogCount} onChange={(e) => setF({ ...f, dogCount: Number(e.target.value) })}>{words(business.industry).tiers.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>}
            </div>
            {svc && svc.frequency !== "once" && svc.frequency !== "monthly" && (
              <Field label="Visit days" hint="Leave blank to use the area's day">
                <div className="flex flex-wrap gap-2">{days.map((d) => (
                  <label key={d} className="flex items-center gap-1.5"><input type="checkbox" checked={f.weekdays.includes(d)} onChange={(e) => setF({ ...f, weekdays: e.target.checked ? [...f.weekdays, d].sort() : f.weekdays.filter((x) => x !== d) })} />{WEEKDAYS[d]}</label>
                ))}</div>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tech" hint="Blank = the area's default"><Select value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })}><option value="">Area default</option>{(team.data?.staff ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
              <Field label="First visit on or after"><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
            </div>
            {svc && <p className="font-semibold">{money(scoopPrice(svc.price, f.dogCount))} per visit</p>}
            <ErrorText error={error} />
            <Button className="w-full" disabled={!f.serviceId} onClick={save}>Start plan</Button>
          </>
        )}
      </div>
    </Modal>
  );
}
