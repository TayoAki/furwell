"use client";
import { addDaysIso } from "@furwell/core";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, ErrorText, Input, PageHeader, Select } from "@/components/ui";
import { download } from "@/lib/api";
import { money, todayIn } from "@/lib/format";

const pct = (v: number | null) => (v == null ? "—" : `${v}%`);

export default function Reports() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [to, setTo] = useState(() => todayIn(business.timezone));
  const [from, setFrom] = useState(() => addDaysIso(todayIn(business.timezone), -29));
  const k = useApi(`${b}/reports/kpis?from=${from}&to=${to}`);
  const pay = useApi(`${b}/reports/payroll?from=${from}&to=${to}`);
  const d = k.data;
  const tiles = d ? [
    { label: "Booked", value: money(d.revenue.booked), sub: `${money(d.revenue.collected)} collected` },
    { label: "Avg ticket", value: money(d.revenue.avgTicket), sub: `${d.volume.bookings} bookings` },
    { label: "Clients served", value: d.clients.served, sub: `${d.clients.new} new · ${d.clients.returning} returning` },
    { label: "90-day retention", value: pct(d.clients.retention90), sub: `of ${d.clients.retentionBase} recent clients came back` },
    { label: "Rebook rate", value: pct(d.rebookRate), sub: "booked again within 7 days of a groom" },
    { label: "Utilization", value: pct(d.utilization), sub: "groomer hours booked" },
    { label: "No-shows", value: pct(d.volume.noShowRate), sub: `cancelled ${pct(d.volume.cancelRate)}` },
    { label: "Recurring / month", value: money(d.recurring.yardMrr + d.recurring.membershipMrr), sub: `${d.recurring.yardPlans} yard plans · ${d.recurring.members} members` },
  ] : [];
  const max = Math.max(1, ...(d?.weekly ?? []).map((w: any) => w.booked));
  return (
    <>
      <PageHeader title="Reports" actions={<>
        <Select aria-label="Payroll export" className="h-8 w-auto text-sm" value="" onChange={(e) => { const fmt = e.target.value; if (fmt) download(`${b}/exports/payroll.csv?from=${from}&to=${to}&format=${fmt}`, `payroll${fmt === "furwell" ? "" : `-${fmt}`}-${from}-to-${to}.csv`); }}>
          <option value="">Payroll export…</option>
          <option value="furwell">Payroll CSV (all details)</option>
          <option value="gusto">For Gusto</option>
          <option value="qbo">For QuickBooks Payroll</option>
        </Select>
        <Button size="sm" variant="secondary" onClick={() => download(`${b}/exports/sales.csv?from=${from}&to=${to}`, `sales-${from}-to-${to}.csv`)} className="whitespace-nowrap">Sales CSV</Button><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" /><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-40" /></>} />
      <ErrorText error={k.error} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{tiles.map((t) => <Card key={t.label} className="p-4"><p className="text-sm text-muted">{t.label}</p><p className="mt-1 font-display text-2xl font-bold">{t.value}</p><p className="text-xs text-muted">{t.sub}</p></Card>)}</div>
      {d?.weekly?.length > 0 && (
        <Card className="mt-6 p-4">
          <h2 className="mb-4 font-semibold">Booked by week</h2>
          <div className="flex h-40 items-end gap-2">{d.weekly.map((w: any) => (
            <div key={w.week} className="flex flex-1 flex-col items-center gap-1" title={`${money(w.booked)} · ${w.visits} visits`}>
              <span className="text-[10px] text-muted">{money(w.booked)}</span>
              <div className="w-full rounded-t bg-ink" style={{ height: `${(w.booked / max) * 110}px` }} />
              <span className="text-[10px] text-muted">{w.week.slice(5)}</span>
            </div>
          ))}</div>
        </Card>
      )}
      <Card className="mt-6 overflow-x-auto">
        <h2 className="px-4 pt-4 font-semibold">Payroll · commission and tips</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-muted"><th className="p-3">Team member</th><th className="p-3">Visits</th><th className="p-3">Service revenue</th><th className="p-3">Commission</th><th className="p-3">Tips</th><th className="p-3">Payout</th></tr></thead>
          <tbody>{(pay.data?.staff ?? []).map((s: any) => <tr key={s.staffId} className="border-t border-line"><td className="p-3 font-semibold">{s.name}</td><td className="p-3">{s.visits}</td><td className="p-3">{money(s.revenue)}</td><td className="p-3">{money(s.commission)} <span className="text-muted">({s.commissionPct}%)</span></td><td className="p-3">{money(s.tips)}</td><td className="p-3 font-semibold">{money(s.payout)}</td></tr>)}</tbody>
          {pay.data && <tfoot><tr className="border-t border-line font-semibold"><td className="p-3">Total</td><td /><td className="p-3">{money(pay.data.totals.revenue)}</td><td /><td className="p-3">{money(pay.data.totals.tips)}</td><td className="p-3">{money(pay.data.totals.payout)}</td></tr></tfoot>}
        </table>
      </Card>
    </>
  );
}
