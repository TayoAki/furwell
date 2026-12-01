"use client";
import { addDaysIso } from "@furwell/core";
import { ChevronLeft, ChevronRight, KeyRound, Navigation, Sparkles } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { RouteMap } from "@/components/RouteMap";
import { Badge, Button, Card, Empty, ErrorText, Input, Modal, PageHeader, Select, statusTone, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { longDate, money, STATUS_LABEL, timeIn, todayIn } from "@/lib/format";

function Routes() {
  const { business, can } = useBusiness();
  const tz = business.timezone;
  const b = `/businesses/${business.id}`;
  const params = useSearchParams();
  const [date, setDate] = useState(() => params.get("date") ?? todayIn(tz));
  const day = useApi(`${b}/routes?date=${date}`);
  const team = useApi(can("front") ? `${b}/team` : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState<{ id: string; reason: string } | null>(null);
  const routes: any[] = day.data?.routes ?? [];
  const unassigned: any[] = day.data?.unassigned ?? [];

  const run = async (key: string, fn: () => Promise<any>, ok?: (r: any) => string) => {
    setBusy(key); setError(null); setMsg(null);
    try { const r = await fn(); if (ok) setMsg(ok(r)); day.reload(); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  const dirs = (stops: any[], base: any) => {
    const pts = stops.filter((s) => s.point && s.status !== "completed").map((s) => `${s.point.lat},${s.point.lng}`);
    if (!pts.length) return null;
    const origin = base ? `${base.lat},${base.lng}` : pts.shift();
    return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${pts.at(-1)}&waypoints=${pts.slice(0, -1).join("|")}&travelmode=driving`;
  };

  return (
    <>
      <PageHeader
        title="Routes"
        sub={`${longDate(date)}${day.data?.maps === "estimated" ? " · drive times are estimates (add MAPBOX_TOKEN on the API for live traffic)" : ""}`}
        actions={<>
          <Button variant="secondary" size="sm" aria-label="Previous day" onClick={() => setDate(addDaysIso(date, -1))}><ChevronLeft size={16} /></Button>
          <Button variant="secondary" size="sm" onClick={() => setDate(todayIn(tz))}>Today</Button>
          <Button variant="secondary" size="sm" aria-label="Next day" onClick={() => setDate(addDaysIso(date, 1))}><ChevronRight size={16} /></Button>
          <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-8 w-40" />
        </>}
      />
      <ErrorText error={day.error ?? error} />
      {msg && <p className="mb-3 text-sm text-success">{msg}</p>}

      {routes.length > 0 && (
        <RouteMap className="mb-6 h-[380px]" routes={routes.map((r) => ({
          color: r.staff.color, base: r.base,
          stops: r.stops.filter((s: any) => s.point).map((s: any) => ({ ...s.point, label: String(r.stops.indexOf(s) + 1), title: `${r.stops.indexOf(s) + 1}. ${s.client.name}`, done: s.status === "completed" })),
        }))} />
      )}

      {routes.length === 0 && unassigned.length === 0 && <Empty>No mobile or yard visits on this day.</Empty>}

      <div className="grid gap-6 xl:grid-cols-2">
        {routes.map((r) => {
          const link = dirs(r.stops, r.base);
          return (
            <Card key={r.staff.id} className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3" style={{ borderTop: `4px solid ${r.staff.color}` }}>
                <div>
                  <p className="font-semibold">{r.staff.name}{r.staff.vehicle ? ` · ${r.staff.vehicle}` : ""}</p>
                  <p className="text-xs text-muted">{r.totals.stops} stops · {r.totals.driveMin} min driving · {r.totals.km} km · back by {timeIn(r.totals.finish, tz)} · {money(r.totals.revenue)}</p>
                </div>
                <div className="flex gap-2">
                  {link && <a href={link} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-3 text-sm"><Navigation size={14} /> Directions</a>}
                  {r.stops.some((s: any) => s.careType === "scoop") && <Button size="sm" variant="secondary" disabled={busy === r.staff.id} onClick={() => run(r.staff.id, () => api("POST", `${b}/routes/optimize`, { date, staffId: r.staff.id }), (x) => x.after < x.before ? `Saved ${x.before - x.after} min of driving for ${r.staff.name}.` : `${r.staff.name}'s route was already in the best order.`)}><Sparkles size={14} /> Optimize</Button>}
                </div>
              </div>
              <ol className="divide-y divide-line">
                {r.stops.map((s: any, i: number) => (
                  <li key={s.id} className="flex gap-3 px-4 py-3 text-sm">
                    <span className="grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold text-white" style={{ background: s.status === "completed" ? "#9ca3af" : r.staff.color }}>{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold">{s.client.name}{s.pets.length ? ` · ${s.pets.join(", ")}` : ""}</p>
                        <Badge tone={statusTone(s.status)}>{STATUS_LABEL[s.status]}</Badge>
                      </div>
                      <p className="text-muted">{s.client.address ?? "No address on file"}</p>
                      <p className="text-xs text-muted">
                        {s.driveMin} min drive{s.km ? ` · ${s.km} km` : ""} · {s.fixedStart ? `booked ${timeIn(s.fixedStart, tz)}` : `arrive ~${timeIn(s.arrive, tz)}`}
                        {s.late && <span className="font-semibold text-danger"> · can't make it on time</span>}
                        {s.etaAt && s.status !== "completed" && <span> · told client ETA {timeIn(s.etaAt, tz)}</span>}
                      </p>
                      <p className="text-xs">{s.services.join(", ")}</p>
                      {(s.client.gateCode || s.client.accessNotes) && <p className="mt-1 flex items-start gap-1 text-xs"><KeyRound size={12} className="mt-0.5 shrink-0" />{[s.client.gateCode && `Gate ${s.client.gateCode}`, s.client.accessNotes].filter(Boolean).join(" · ")}</p>}
                      {s.proofPhotoUrl && <a href={s.proofPhotoUrl} target="_blank" rel="noreferrer" className="text-xs underline">Proof photo</a>}
                      {["confirmed", "checked_in", "in_progress"].includes(s.status) && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {!s.enRouteAt && s.status !== "in_progress" && <Button size="sm" variant="secondary" disabled={busy === `o${s.id}`} onClick={() => run(`o${s.id}`, () => api("POST", `${b}/appointments/${s.id}/on-my-way`, {}), (x) => x.sentVia ? `Sent: “${x.message}”` : "Marked on the way. The client has no phone or email to notify.")}>On my way</Button>}
                          {s.careType === "scoop" && <Button size="sm" disabled={busy === `c${s.id}`} onClick={() => run(`c${s.id}`, () => api("POST", `${b}/appointments/${s.id}/complete`, {}), () => `${s.client.name}'s yard marked done.`)}>Done</Button>}
                          {s.status === "confirmed" && <Button size="sm" variant="ghost" onClick={() => setSkip({ id: s.id, reason: "" })}>Skip</Button>}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
          );
        })}
      </div>

      {unassigned.length > 0 && (
        <Card className="mt-6 divide-y divide-line text-sm">
          <div className="flex items-center justify-between px-4 py-3"><h2 className="font-semibold">Not on a route yet</h2>{can("front") && <Button size="sm" onClick={() => run("dispatch", () => api("POST", `${b}/dispatch/yard`, { date }), (x) => `Assigned ${x.assigned} visit${x.assigned === 1 ? "" : "s"} to the closest routes.`)}>Auto-assign</Button>}</div>
          {unassigned.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span><span className="font-semibold">{u.client}</span> · {u.address ?? "No address"}{!u.point && <span className="text-warning"> · address not on the map</span>}</span>
              {can("front") && (
                <Select className="h-8 w-48" defaultValue="" onChange={(e) => e.target.value && run(`a${u.id}`, () => api("POST", `${b}/appointments/${u.id}/assign`, { staffId: e.target.value }), () => "Added to the route.")}>
                  <option value="">Assign to…</option>
                  {(team.data?.staff ?? []).filter((s: any) => s.active).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              )}
            </div>
          ))}
        </Card>
      )}

      <Modal open={!!skip} onClose={() => setSkip(null)} title="Skip this visit">
        {skip && (
          <div className="space-y-3 text-sm">
            <p className="text-muted">We'll text the client the reason. They aren't charged for a skipped visit.</p>
            <Textarea value={skip.reason} placeholder="Gate was locked" onChange={(e) => setSkip({ ...skip, reason: e.target.value })} />
            <Button className="w-full" disabled={skip.reason.trim().length < 2} onClick={() => run(`s${skip.id}`, () => api("POST", `${b}/appointments/${skip.id}/skip`, { reason: skip.reason.trim() }), () => "Visit skipped and the client was told.").then(() => setSkip(null))}>Skip and notify</Button>
          </div>
        )}
      </Modal>
    </>
  );
}

export default function Page() {
  return <Suspense><Routes /></Suspense>;
}
