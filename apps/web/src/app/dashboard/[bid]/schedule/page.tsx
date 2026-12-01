"use client";
import { addDaysIso } from "@furwell/core";
import clsx from "clsx";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { money, todayIn } from "@/lib/format";

const hm = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
const weekStart = (d: string) => addDaysIso(d, -new Date(`${d}T12:00:00Z`).getUTCDay());
const TABS = ["Shifts", "Time clock", "Time off", "Timesheets"] as const;

export default function Schedule() {
  const { business, can } = useBusiness();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Shifts");
  return (
    <>
      <PageHeader title="Schedule" sub="Who works when, time off, and hours worked for payroll." />
      <div className="mb-5 flex gap-2">{TABS.filter((t) => t !== "Timesheets" || can("manage")).map((t) => <button key={t} onClick={() => setTab(t)} className={clsx("h-9 rounded-full px-4 text-sm", tab === t ? "bg-ink text-white" : "border border-line bg-white")}>{t}</button>)}</div>
      {tab === "Shifts" && <Shifts />}
      {tab === "Time clock" && <Clock />}
      {tab === "Time off" && <TimeOff />}
      {tab === "Timesheets" && <Timesheets tz={business.timezone} />}
    </>
  );
}

function Shifts() {
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const tz = business.timezone;
  const [from, setFrom] = useState(() => weekStart(todayIn(tz)));
  const to = addDaysIso(from, 6);
  const data = useApi(`${b}/shifts?from=${from}&to=${to}`);
  const team = useApi(`${b}/team`);
  const [add, setAdd] = useState<{ staffId: string; day: string; start: string; end: string; role: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(from, i));
  const staff: any[] = (team.data?.staff ?? []).filter((s: any) => s.active);
  const rows: any[] = data.data?.shifts ?? [];
  const local = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso));
  const save = async () => {
    if (!add) return;
    setError(null);
    // Wall-clock time in the business's time zone → instant (independent of the browser's zone).
    const offset = (d: string) => { const u = new Date(`${d}T12:00:00Z`); return u.getTime() - Date.parse(`${u.toLocaleString("en-US", { timeZone: tz })} UTC`); };
    const at = (t: string) => new Date(Date.parse(`${add.day}T${t}:00Z`) + offset(add.day)).toISOString();
    try { await api("POST", `${b}/shifts`, { staffId: add.staffId, startsAt: at(add.start), endsAt: at(add.end), role: add.role }); setAdd(null); data.reload(); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => setFrom(addDaysIso(from, -7))}>← Week</Button>
        <span className="text-sm font-semibold">{from} – {to}</span>
        <Button size="sm" variant="secondary" onClick={() => setFrom(addDaysIso(from, 7))}>Week →</Button>
        {can("manage") && <Button size="sm" className="ml-auto" disabled={!rows.some((r) => !r.published)} onClick={async () => { await api("POST", `${b}/shifts/publish`, { from, to }); data.reload(); }}>Publish week</Button>}
      </div>
      <ErrorText error={data.error ?? error} />
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[800px] text-sm">
          <thead><tr><th className="w-36 p-2 text-left">Team</th>{days.map((d) => <th key={d} className="border-l border-line p-2 font-medium">{new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", day: "numeric", timeZone: "UTC" })}</th>)}</tr></thead>
          <tbody>{staff.map((s) => (
            <tr key={s.id} className="border-t border-line">
              <td className="p-2 font-semibold">{s.name}</td>
              {days.map((d) => (
                <td key={d} className="border-l border-line p-1 align-top">
                  {rows.filter((r) => r.staffId === s.id && dayOf(r.startsAt) === d).map((r) => (
                    <div key={r.id} className={clsx("mb-1 rounded px-1.5 py-1 text-xs", r.published ? "bg-ink text-white" : "border border-dashed border-line-strong")}>
                      {local(r.startsAt)}–{local(r.endsAt)}{r.role ? ` · ${r.role}` : ""}
                      {can("manage") && <button aria-label="Delete shift" className="ml-1 opacity-60" onClick={async () => { await api("DELETE", `${b}/shifts/${r.id}`); data.reload(); }}>×</button>}
                    </div>
                  ))}
                  {can("manage") && <button className="text-xs text-muted" onClick={() => setAdd({ staffId: s.id, day: d, start: "09:00", end: "17:00", role: "" })}>+ shift</button>}
                </td>
              ))}
            </tr>
          ))}</tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted">Dashed shifts are drafts. Publishing sends everyone their schedule.</p>
      <Modal open={!!add} onClose={() => setAdd(null)} title="Add shift">
        {add && <div className="space-y-3 text-sm">
          <p>{staff.find((s) => s.id === add.staffId)?.name} · {add.day}</p>
          <div className="grid grid-cols-2 gap-3"><Field label="Start"><Input type="time" value={add.start} onChange={(e) => setAdd({ ...add, start: e.target.value })} /></Field><Field label="End"><Input type="time" value={add.end} onChange={(e) => setAdd({ ...add, end: e.target.value })} /></Field></div>
          <Field label="Role (optional)"><Input value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })} placeholder="Bather, Front desk" /></Field>
          <Button className="w-full" onClick={save}>Add</Button>
        </div>}
      </Modal>
    </>
  );
}

function Clock() {
  const { business, can, staffId } = useBusiness() as any;
  const b = `/businesses/${business.id}`;
  const team = useApi(can("manage") ? `${b}/team` : null);
  const [who, setWho] = useState<string>(staffId ?? "");
  const st = useApi(who || staffId ? `${b}/clock${who ? `?staffId=${who}` : ""}` : null);
  const [error, setError] = useState<string | null>(null);
  const act = async (path: string) => { setError(null); try { await api("POST", `${b}/clock/${path}`, who ? { staffId: who } : {}); st.reload(); } catch (e) { setError(errMsg(e)); } };
  const open = st.data?.open;
  return (
    <Card className="max-w-md space-y-4 p-5 text-sm">
      {can("manage") && <Field label="Clocking for"><Select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Me</option>{(team.data?.staff ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
      {open ? <p className="text-lg font-semibold">Clocked in since {new Date(open.clockIn).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}{open.breakStartedAt ? " · on break" : ""}</p> : <p className="text-lg font-semibold">Not clocked in</p>}
      <ErrorText error={error ?? st.error} />
      <div className="flex gap-2">
        {!open ? <Button onClick={() => act("in")}>Clock in</Button> : <>
          <Button variant="secondary" onClick={() => act("break")}>{open.breakStartedAt ? "End break" : "Start break"}</Button>
          <Button onClick={() => act("out")}>Clock out</Button>
        </>}
      </div>
    </Card>
  );
}

function TimeOff() {
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const today = todayIn(business.timezone);
  const data = useApi(`${b}/shifts?from=${today}&to=${today}`);
  const team = useApi(`${b}/team`);
  const [f, setF] = useState({ staffId: "", start: "", end: "", reason: "" });
  const [error, setError] = useState<string | null>(null);
  const name = (id: string) => (team.data?.staff ?? []).find((s: any) => s.id === id)?.name ?? "";
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="divide-y divide-line text-sm">
        <h2 className="px-4 py-3 font-semibold">Requests</h2>
        {(data.data?.timeOff ?? []).length === 0 && <p className="p-4 text-muted">No requests.</p>}
        {(data.data?.timeOff ?? []).map((r: any) => (
          <div key={r.id} className="flex items-center justify-between gap-2 px-4 py-3">
            <span><span className="font-semibold">{name(r.staffId)}</span> · {r.startsAt.slice(0, 10)} → {r.endsAt.slice(0, 10)}{r.reason ? ` · ${r.reason}` : ""}</span>
            {r.status === "pending" && can("manage") ? <span className="flex gap-2"><Button size="sm" onClick={async () => { await api("POST", `${b}/time-off-requests/${r.id}/decide`, { approve: true }); data.reload(); }}>Approve</Button><Button size="sm" variant="ghost" onClick={async () => { await api("POST", `${b}/time-off-requests/${r.id}/decide`, { approve: false }); data.reload(); }}>Decline</Button></span> : <Badge tone={r.status === "approved" ? "success" : r.status === "denied" ? "danger" : "warning"}>{r.status}</Badge>}
          </div>
        ))}
      </Card>
      <Card className="space-y-3 p-5 text-sm">
        <h2 className="font-semibold">Request time off</h2>
        {can("manage") && <Field label="For"><Select value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })}><option value="">Me</option>{(team.data?.staff ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
        <div className="grid grid-cols-2 gap-3"><Field label="From"><Input type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field><Field label="To"><Input type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field></div>
        <Field label="Reason"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <ErrorText error={error} />
        <Button disabled={!f.start || !f.end} onClick={async () => { setError(null); try { await api("POST", `${b}/time-off-requests`, { staffId: f.staffId || undefined, startsAt: new Date(f.start).toISOString(), endsAt: new Date(f.end).toISOString(), reason: f.reason }); setF({ staffId: "", start: "", end: "", reason: "" }); data.reload(); } catch (e) { setError(errMsg(e)); } }}>Send request</Button>
        <p className="text-xs text-muted">Approved time off blocks online booking for those hours.</p>
      </Card>
    </div>
  );
}

function Timesheets({ tz }: { tz: string }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [from, setFrom] = useState(() => weekStart(todayIn(tz)));
  const [to, setTo] = useState(() => addDaysIso(weekStart(todayIn(tz)), 6));
  const d = useApi(`${b}/time-entries?from=${from}&to=${to}`);
  return (
    <>
      <div className="mb-3 flex gap-2"><Input type="date" className="h-8 w-40" value={from} onChange={(e) => setFrom(e.target.value)} /><Input type="date" className="h-8 w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-muted"><th className="p-3">Team member</th><th className="p-3">Regular</th><th className="p-3">Overtime</th><th className="p-3">Rate</th><th className="p-3">Hourly pay</th></tr></thead>
          <tbody>{(d.data?.timesheet ?? []).map((r: any) => <tr key={r.staffId} className="border-t border-line"><td className="p-3 font-semibold">{r.name}{r.open ? " · clocked in" : ""}</td><td className="p-3">{hm(r.regularMin)}</td><td className="p-3">{hm(r.overtimeMin)}</td><td className="p-3">{r.hourlyRate ? `${money(r.hourlyRate)}/h` : "—"}</td><td className="p-3">{money(r.hourlyPay)}</td></tr>)}</tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted">Overtime is time past 40 hours in a week, paid at 1.5×. Commission and tips are on Reports → Payroll.</p>
    </>
  );
}
