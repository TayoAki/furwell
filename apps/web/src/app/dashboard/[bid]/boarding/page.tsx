"use client";
import { addDaysIso } from "@furwell/core";
import clsx from "clsx";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, ErrorText, Input, PageHeader } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { CareBoard } from "@/components/care";
import { todayIn } from "@/lib/format";

/** Two-week kennel board: who's in which kennel each night, plus daycare head count. */
export default function Boarding() {
  const { business, can } = useBusiness();
  const [from, setFrom] = useState(() => todayIn(business.timezone));
  const days = Array.from({ length: 14 }, (_, i) => addDaysIso(from, i));
  const cal = useApi(`/businesses/${business.id}/calendar?date=${from}&days=14`);
  const [unitName, setUnitName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const units: any[] = cal.data?.units ?? [];
  const appts: any[] = (cal.data?.appointments ?? []).filter((a: any) => a.status !== "cancelled");
  const stays = appts.filter((a) => a.careType === "boarding");
  const daycare = appts.filter((a) => a.careType === "daycare");
  return (
    <>
      <PageHeader title="Boarding & daycare" sub={`Daycare capacity: ${business.settings.daycareCapacity} pets/day`} actions={<><Button variant="secondary" size="sm" onClick={() => setFrom(addDaysIso(from, -7))}>← Week</Button><Button variant="secondary" size="sm" onClick={() => setFrom(addDaysIso(from, 7))}>Week →</Button></>} />
      <ErrorText error={cal.error ?? error} />
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[900px] border-collapse text-xs">
          <thead><tr><th className="w-28 border-b border-line p-2 text-left">Kennel</th>{days.map((d) => <th key={d} className="border-b border-l border-line p-2 font-medium">{new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", day: "numeric", timeZone: "UTC" })}</th>)}</tr></thead>
          <tbody>
            {units.map((u) => (
              <tr key={u.id}>
                <td className="border-b border-line p-2 font-semibold">{u.name}<span className="block font-normal text-muted">{u.maxSize}</span></td>
                {days.map((d) => {
                  const s = stays.find((x) => x.unitId === u.id && x.checkIn <= d && x.checkOut > d);
                  return <td key={d} className={clsx("border-b border-l border-line p-1", s && "bg-ink/90 text-white")} title={s ? `${s.pets.map((p: any) => p.name).join(", ")} · ${s.client?.firstName}` : ""}>{s && (s.checkIn === d || d === days[0]) ? s.pets.map((p: any) => p.name).join(", ") : ""}</td>;
                })}
              </tr>
            ))}
            <tr>
              <td className="p-2 font-semibold">Daycare</td>
              {days.map((d) => { const n = daycare.filter((a) => a.checkIn === d).reduce((s, a) => s + a.petCount, 0); return <td key={d} className={clsx("border-l border-line p-2 text-center", n >= business.settings.daycareCapacity && "font-bold text-danger")}>{n || ""}</td>; })}
            </tr>
          </tbody>
        </table>
      </Card>
      {can("manage") && (
        <form className="mt-4 flex max-w-md gap-2" onSubmit={async (e) => { e.preventDefault(); try { await api("POST", `/businesses/${business.id}/lodging`, { name: unitName }); setUnitName(""); cal.reload(); } catch (err) { setError(errMsg(err)); } }}>
          <Input placeholder="New kennel, run or suite name" value={unitName} onChange={(e) => setUnitName(e.target.value)} />
          <Button disabled={!unitName}>Add</Button>
        </form>
      )}
      <CareBoard date={todayIn(business.timezone)} />
    </>
  );
}
