"use client";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { toHHMM, toMin, WEEKDAYS } from "@/lib/format";

type Win = { weekday: number; start: number; end: number };

export default function Team() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const team = useApi(`${b}/team`);
  const [edit, setEdit] = useState<any | null>(null);
  const [hours, setHours] = useState<Win[]>([]);
  const [invite, setInvite] = useState<{ email: string; role: string; staffId: string } | null>(null);
  const [off, setOff] = useState<{ staffId: string; start: string; end: string; reason: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, after: () => void) => {
    setError(null);
    try { await fn(); after(); team.reload(); } catch (e) { setError(errMsg(e)); }
  };
  const open = (s: any) => { setEdit(s ? { ...s, vehicle: s.vehicle ?? "", baseAddress: s.baseAddress ?? "" } : { name: "", title: "Groomer", color: "#4f46e5", bookableOnline: true, commissionPct: 0, vehicle: "", baseAddress: "" }); setHours(s?.hours ?? [2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: 540, end: 1020 }))); setError(null); };
  const save = () => {
    const payload = { name: edit.name, title: edit.title, color: edit.color, bookableOnline: edit.bookableOnline, commissionPct: Number(edit.commissionPct), hours, vehicle: edit.vehicle || null, ...(edit.hourlyRateIn !== undefined ? { hourlyRate: Math.round(Number(edit.hourlyRateIn || 0) * 100) } : {}), ...(edit.baseAddress !== (edit.id ? (team.data?.staff ?? []).find((x: any) => x.id === edit.id)?.baseAddress ?? "" : "") ? { baseAddress: edit.baseAddress || null, ...(edit.baseAddress ? {} : { baseLat: null, baseLng: null }) } : {}) };
    return run(() => (edit.id ? api("PATCH", `${b}/staff/${edit.id}`, payload) : api("POST", `${b}/staff`, payload)),
    () => setEdit(null));
  };
  const staff: any[] = team.data?.staff ?? [];
  return (
    <>
      <PageHeader title="Team" sub="Working hours, breaks and time off decide what customers can book." actions={<><Button variant="secondary" onClick={() => setInvite({ email: "", role: "staff", staffId: "" })}>Invite</Button><Button onClick={() => open(null)}>Add groomer</Button></>} />
      <ErrorText error={team.error} />
      <div className="grid gap-4 md:grid-cols-2">
        {staff.map((s) => (
          <Card key={s.id} className="p-4 text-sm">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-2 text-base font-semibold"><span className="size-3 rounded-full" style={{ background: s.color }} />{s.name}</p>
              <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => setOff({ staffId: s.id, start: "", end: "", reason: "" })}>Time off</Button><Button size="sm" variant="secondary" onClick={() => open(s)}>Edit</Button></div>
            </div>
            <p className="text-muted">{s.title}{s.vehicle ? ` · ${s.vehicle}` : ""}{s.member ? ` · ${s.member}` : ""}{!s.bookableOnline ? " · not bookable online" : ""}{!s.active ? " · inactive" : ""}</p>
            <p className="mt-2">{WEEKDAYS.map((d, i) => { const w = s.hours.filter((h: Win) => h.weekday === i); return w.length ? `${d} ${w.map((h: Win) => `${toHHMM(h.start)}–${toHHMM(h.end)}`).join(", ")}` : null; }).filter(Boolean).join(" · ") || "No hours set"}</p>
          </Card>
        ))}
      </div>
      {(team.data?.members ?? []).length > 0 && (
        <Card className="mt-6 divide-y divide-line text-sm">
          <h2 className="px-4 py-3 font-semibold">People with access</h2>
          {team.data.members.map((m: any) => <div key={m.id} className="flex justify-between px-4 py-2.5"><span>{m.name} · {m.email}</span><Badge>{m.role.replace("_", " ")}</Badge></div>)}
          {team.data.invites.map((i: any) => <div key={i.id} className="flex justify-between px-4 py-2.5 text-muted"><span>{i.email}</span><Badge tone="warning">invited · {i.role.replace("_", " ")}</Badge></div>)}
        </Card>
      )}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${edit.name}` : "Add groomer"} wide>
        {edit && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-3 gap-3">
              <Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="Title"><Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
              <Field label="Calendar color"><Input type="color" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value })} /></Field>
              <Field label="Commission %"><Input type="number" min={0} max={100} value={edit.commissionPct} onChange={(e) => setEdit({ ...edit, commissionPct: e.target.value })} /></Field>
              <Field label="Hourly rate $" hint="For the time clock; 0 = commission only"><Input inputMode="decimal" value={edit.hourlyRateIn ?? ((edit.hourlyRate ?? 0) / 100).toString()} onChange={(e) => setEdit({ ...edit, hourlyRateIn: e.target.value })} /></Field>
              <label className="col-span-2 flex items-center gap-2 pt-6"><input type="checkbox" checked={edit.bookableOnline} onChange={(e) => setEdit({ ...edit, bookableOnline: e.target.checked })} /> Customers can book online</label>
            </div>
            {business.kind !== "salon" && business.kind !== "facility" && (
              <div className="grid grid-cols-3 gap-3">
                <Field label="Van / truck"><Input value={edit.vehicle} onChange={(e) => setEdit({ ...edit, vehicle: e.target.value })} placeholder="Van 1" /></Field>
                <div className="col-span-2"><Field label="Route starts and ends at" hint={edit.baseLat != null ? "On the map ✓" : "Their home or where the van parks"}><Input value={edit.baseAddress} onChange={(e) => setEdit({ ...edit, baseAddress: e.target.value })} /></Field></div>
              </div>
            )}
            <div>
              <p className="mb-2 font-semibold">Weekly hours</p>
              <p className="mb-3 text-xs text-muted">Add two windows on a day to leave a break between them.</p>
              {WEEKDAYS.map((d, wd) => (
                <div key={d} className="flex flex-wrap items-center gap-2 border-b border-line py-2">
                  <span className="w-10 font-semibold">{d}</span>
                  {hours.filter((h) => h.weekday === wd).map((h) => {
                    const idx = hours.indexOf(h);
                    const set = (patch: Partial<Win>) => setHours(hours.map((x, i) => (i === idx ? { ...x, ...patch } : x)));
                    return (
                      <span key={idx} className="flex items-center gap-1">
                        <Input type="time" className="h-8 w-28" value={toHHMM(h.start)} onChange={(e) => set({ start: toMin(e.target.value) })} />–
                        <Input type="time" className="h-8 w-28" value={toHHMM(h.end)} onChange={(e) => set({ end: toMin(e.target.value) })} />
                        <button aria-label="Remove window" onClick={() => setHours(hours.filter((_, i) => i !== idx))} className="p-1 text-muted"><Trash2 size={14} /></button>
                      </span>
                    );
                  })}
                  <button onClick={() => setHours([...hours, { weekday: wd, start: 540, end: 1020 }])} className="flex items-center gap-1 text-xs text-muted underline"><Plus size={12} /> window</button>
                </div>
              ))}
            </div>
            <ErrorText error={error} />
            <Button className="w-full" onClick={save}>Save</Button>
          </div>
        )}
      </Modal>

      <Modal open={!!invite} onClose={() => setInvite(null)} title="Invite to your team">
        {invite && (
          <div className="space-y-3 text-sm">
            <Field label="Email"><Input type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></Field>
            <Field label="Role"><Select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}><option value="staff">Groomer / staff (own schedule)</option><option value="front_desk">Front desk (calendar & clients)</option><option value="manager">Manager (everything but billing)</option></Select></Field>
            <Field label="Their calendar column"><Select value={invite.staffId} onChange={(e) => setInvite({ ...invite, staffId: e.target.value })}><option value="">None</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <ErrorText error={error} />
            <Button className="w-full" disabled={!invite.email} onClick={() => run(() => api("POST", `${b}/invites`, { email: invite.email, role: invite.role, staffId: invite.staffId || null }), () => setInvite(null))}>Send invite</Button>
          </div>
        )}
      </Modal>

      <Modal open={!!off} onClose={() => setOff(null)} title="Add time off">
        {off && (
          <div className="space-y-3 text-sm">
            <Field label="From"><Input type="datetime-local" value={off.start} onChange={(e) => setOff({ ...off, start: e.target.value })} /></Field>
            <Field label="To"><Input type="datetime-local" value={off.end} onChange={(e) => setOff({ ...off, end: e.target.value })} /></Field>
            <Field label="Reason (private)"><Input value={off.reason} onChange={(e) => setOff({ ...off, reason: e.target.value })} /></Field>
            <ErrorText error={error} />
            <Button className="w-full" disabled={!off.start || !off.end} onClick={() => run(() => api("POST", `${b}/staff/${off.staffId}/time-off`, { start: new Date(off.start).toISOString(), end: new Date(off.end).toISOString(), reason: off.reason }), () => setOff(null))}>Block this time</Button>
          </div>
        )}
      </Modal>
    </>
  );
}
