"use client";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, ErrorText, Field, Input, PageHeader, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { centsFromInput, money, todayIn } from "@/lib/format";

/** What came in, what the baked goods cost (from recipes), what else you spent, and what's left. */
export default function Money() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const today = todayIn(business.timezone);
  const [month, setMonth] = useState(today.slice(0, 7));
  const from = `${month}-01`;
  const to = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const r = useApi(`${b}/bakery/money?from=${from}&to=${to}`);
  const cost = useApi(`${b}/bakery/costing`);
  const [e, setE] = useState({ date: today, amount: "", category: "Ingredients", note: "", ingredientId: "", qty: "" });
  const [error, setError] = useState<string | null>(null);
  const d = r.data;
  const add = async () => {
    setError(null);
    try {
      await api("POST", `${b}/bakery/expenses`, { date: e.date, amount: centsFromInput(e.amount), category: e.category, note: e.note || undefined, ingredientId: e.ingredientId || null, qty: e.qty ? Number(e.qty) : null });
      setE({ ...e, amount: "", note: "", qty: "" }); r.reload(); cost.reload();
    } catch (x) { setError(errMsg(x)); }
  };
  const ing = (cost.data?.ingredients ?? []).find((i: any) => i.id === e.ingredientId);
  return (
    <>
      <PageHeader title="Money" sub="Profit from your recipes' costs, plus a cash view from what you actually spent." actions={<Input type="month" value={month} onChange={(x) => setMonth(x.target.value)} className="w-40" />} />
      <ErrorText error={r.error ?? error} />
      {d && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat k="Sales" v={money(d.revenue - d.passThrough)} sub={`${d.orders} orders · tax and tips not counted`} />
          <Stat k="Ingredients and packaging used" v={money(d.cogs)} sub="From recipes at today's prices" />
          <Stat k="Other spending" v={money(d.otherExpenses)} sub="Everything but ingredients" />
          <Stat k="Profit" v={money(d.profit)} sub={`Cash view: ${money(d.cashProfit)} after ${money(d.ingredientPurchases)} of ingredient buys`} strong />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card className="p-4 text-sm">
          <h2 className="mb-3 font-semibold">Spending this month</h2>
          {!d?.expenses?.length ? <p className="text-muted">Nothing logged yet.</p> : (
            <ul className="divide-y divide-line">{d.expenses.map((x: any) => (
              <li key={x.id} className="flex items-center justify-between gap-3 py-2"><span>{x.date} · <b>{x.category}</b>{x.note ? ` · ${x.note}` : ""}</span>
                <span className="flex items-center gap-2"><b>{money(x.amount)}</b><button aria-label="Delete" onClick={async () => { await api("DELETE", `${b}/bakery/expenses/${x.id}`); r.reload(); }} className="text-muted"><Trash2 size={14} /></button></span></li>
            ))}</ul>
          )}
        </Card>
        <Card className="space-y-3 p-4 text-sm">
          <h2 className="font-semibold">Log spending</h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date"><Input type="date" value={e.date} onChange={(x) => setE({ ...e, date: x.target.value })} /></Field>
            <Field label="Amount $"><Input inputMode="decimal" value={e.amount} onChange={(x) => setE({ ...e, amount: x.target.value })} /></Field>
          </div>
          <Field label="What for"><Select value={e.category} onChange={(x) => setE({ ...e, category: x.target.value })}>{["Ingredients", "Packaging", "Equipment", "Fees and permits", "Marketing", "Other"].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          {e.category === "Ingredients" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Ingredient (optional)"><Select value={e.ingredientId} onChange={(x) => setE({ ...e, ingredientId: x.target.value })}><option value="">—</option>{(cost.data?.ingredients ?? []).map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
              {ing && <Field label={`How much (${ing.purchaseUnit})`}><Input type="number" min={0} step="any" value={e.qty} onChange={(x) => setE({ ...e, qty: x.target.value })} /></Field>}
            </div>
          )}
          {ing && <p className="text-muted">Updates {ing.name}&apos;s price to what you paid{ing.stockQty != null ? " and adds it to what's on hand" : ""}.</p>}
          <Field label="Note"><Input value={e.note} onChange={(x) => setE({ ...e, note: x.target.value })} /></Field>
          <Button className="w-full" disabled={!e.amount} onClick={add}>Add</Button>
        </Card>
      </div>
    </>
  );
}

const Stat = ({ k, v, sub, strong }: { k: string; v: string; sub: string; strong?: boolean }) => (
  <Card className="p-4"><p className="text-sm text-muted">{k}</p><p className={`font-display text-2xl font-bold ${strong ? "text-success" : ""}`}>{v}</p><p className="mt-1 text-xs text-muted">{sub}</p></Card>
);
