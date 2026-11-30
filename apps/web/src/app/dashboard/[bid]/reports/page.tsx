"use client";
import { addDaysIso } from "@furwell/core";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Card, ErrorText, Input, PageHeader } from "@/components/ui";
import { money, STATUS_LABEL, todayIn } from "@/lib/format";

export default function Reports() {
  const { business } = useBusiness();
  const [to, setTo] = useState(() => todayIn(business.timezone));
  const [from, setFrom] = useState(() => addDaysIso(todayIn(business.timezone), -29));
  const r = useApi(`/businesses/${business.id}/reports/summary?from=${from}&to=${to}`);
  const team = useApi(`/businesses/${business.id}/team`);
  const d = r.data;
  const booked = d?.byCareType.reduce((s: number, x: any) => s + x.booked, 0) ?? 0;
  const tiles = [
    { label: "Booked", value: money(booked) },
    { label: "Collected", value: money(d?.payments?.collected ?? 0) },
    { label: "Bookings", value: d?.byCareType.reduce((s: number, x: any) => s + x.n, 0) ?? 0 },
    { label: "New clients", value: d?.newClients ?? 0 },
  ];
  return (
    <>
      <PageHeader title="Reports" actions={<><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" /><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-40" /></>} />
      <ErrorText error={r.error} />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">{tiles.map((t) => <Card key={t.label} className="p-4"><p className="text-sm text-muted">{t.label}</p><p className="mt-1 font-display text-2xl font-bold">{t.value}</p></Card>)}</div>
      <div className="mt-6 grid gap-6 md:grid-cols-3">
        <Card className="p-4 text-sm"><h2 className="mb-3 font-semibold">By service</h2>{(d?.topServices ?? []).map((s: any) => <div key={s.name} className="flex justify-between py-1"><span>{s.name} × {s.n}</span><span>{money(s.amount)}</span></div>)}</Card>
        <Card className="p-4 text-sm"><h2 className="mb-3 font-semibold">By groomer</h2>{(d?.byStaff ?? []).map((s: any) => <div key={s.staffId} className="flex justify-between py-1"><span>{team.data?.staff.find((x: any) => x.id === s.staffId)?.name ?? "Unassigned"} · {s.n}</span><span>{money(s.booked)}</span></div>)}</Card>
        <Card className="p-4 text-sm"><h2 className="mb-3 font-semibold">By status</h2>{(d?.byStatus ?? []).map((s: any) => <div key={s.status} className="flex justify-between py-1"><span>{STATUS_LABEL[s.status]}</span><span>{s.n}</span></div>)}</Card>
      </div>
    </>
  );
}
