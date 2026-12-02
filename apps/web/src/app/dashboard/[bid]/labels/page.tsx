"use client";
import { Printer } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, Field, Input, PageHeader, Select } from "@/components/ui";
import { longDate, todayIn } from "@/lib/format";

/** Product labels: name, ingredients by weight, allergens, net weight, business, the state statement and date made. */
export default function Labels() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const services = useApi(`${b}/services`);
  const items = (services.data?.services ?? []).filter((s: any) => s.careType === "event" && s.active && !s.isAddon);
  const [id, setId] = useState("");
  const [date, setDate] = useState(() => todayIn(business.timezone));
  const [count, setCount] = useState(6);
  const label = useApi(id ? `${b}/bakery/labels/${id}?date=${date}` : null);
  const l = label.data?.label;
  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Labels" sub="Prints on plain paper or 2 × 3 in sticker sheets. Ingredients and allergens come from the item's recipe." />
        <Card className="mb-6 grid gap-3 p-4 text-sm sm:grid-cols-4">
          <Field label="Item"><Select value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose…</option>{items.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Made on"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="How many"><Input type="number" min={1} max={60} value={count} onChange={(e) => setCount(Math.max(1, Math.min(60, Number(e.target.value))))} /></Field>
          <div className="flex items-end"><Button disabled={!l} onClick={() => window.print()}><Printer size={14} /> Print</Button></div>
        </Card>
        {l?.missing?.length > 0 && <Card className="mb-6 border-warning p-4 text-sm"><p className="font-semibold">Before you print</p><ul className="mt-1 list-disc pl-5 text-muted">{l.missing.map((m: string) => <li key={m}>{m}</li>)}</ul></Card>}
      </div>
      {l && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:grid-cols-3 print:gap-2">
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="break-inside-avoid rounded-lg border border-black bg-white p-3 text-[9pt] leading-snug text-black print:h-[2in] print:overflow-hidden print:rounded-none">
              <p className="text-[12pt] font-bold">{l.name}</p>
              {l.ingredients && <p className="mt-1"><b>Ingredients:</b> {l.ingredients}.</p>}
              {l.contains && <p className="font-bold">{l.contains}</p>}
              {l.netWeight && <p className="mt-1">Net wt. {l.netWeight}</p>}
              <p className="mt-1">{l.business}{l.address ? `, ${l.address}` : ""}</p>
              {l.madeOn && <p>Made on {longDate(l.madeOn)}</p>}
              {l.statement && <p className="mt-1 text-[10pt] font-semibold">{l.statement}</p>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
