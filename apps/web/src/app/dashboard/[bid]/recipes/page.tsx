"use client";
import { MAJOR_ALLERGENS, UNIT_KEYS, UNITS } from "@furwell/core";
import clsx from "clsx";
import { Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { centsFromInput, dollarsForInput, money } from "@/lib/format";

type Line = { ingredientId?: string | null; recipeId?: string | null; qty: number; unit: string; name?: string };

/** Ingredients, recipes and what each menu item really costs, with a suggested price at your target margin. */
export default function Recipes() {
  const { business, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const data = useApi(`${b}/bakery/costing`);
  const [ing, setIng] = useState<any | null>(null);
  const [rec, setRec] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = data.data;
  const s = d?.settings;
  const saveRates = async (patch: any) => { try { await api("PUT", `${b}/bakery/settings`, patch); data.reload(); reload(); } catch (e) { setError(errMsg(e)); } };
  return (
    <>
      <PageHeader title="Recipes & costs" sub="Enter what you pay for ingredients once. Every recipe and menu item's cost updates when a price changes." />
      <ErrorText error={data.error ?? error} />
      {s && (
        <Card className="mb-6 grid gap-3 p-4 text-sm sm:grid-cols-3">
          <Field label="Your time, $ per hour"><Input inputMode="decimal" defaultValue={dollarsForInput(s.laborRate)} onBlur={(e) => saveRates({ laborRate: centsFromInput(e.target.value) })} /></Field>
          <Field label="Overhead, % of ingredients + time" hint="Utilities, gas, wear and tear."><Input type="number" min={0} defaultValue={s.overheadPct} onBlur={(e) => saveRates({ overheadPct: Number(e.target.value) })} /></Field>
          <Field label="Target margin %" hint="Suggested price = cost ÷ (1 − margin)."><Input type="number" min={0} max={95} defaultValue={s.targetMarginPct} onBlur={(e) => saveRates({ targetMarginPct: Number(e.target.value) })} /></Field>
        </Card>
      )}

      {d && (
        <Card className="mb-8 overflow-x-auto p-0 text-sm">
          <div className="px-4 py-3"><h2 className="font-semibold">Menu items</h2><p className="text-muted">Link a recipe on Menu → item. Ingredients, time, overhead and packaging add up to the cost.</p></div>
          <table className="w-full min-w-[680px] text-left">
            <thead className="border-y border-line text-muted"><tr><th className="px-4 py-2 font-medium">Item</th><th className="font-medium">Price</th><th className="font-medium">Ingredients</th><th className="font-medium">Time</th><th className="font-medium">Overhead + pack</th><th className="font-medium">Cost</th><th className="font-medium">Margin</th><th className="pr-4 font-medium">Suggested</th></tr></thead>
            <tbody>{d.products.map((p: any) => (
              <tr key={p.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2 font-semibold">{p.name}{!p.recipeId && <span className="ml-1 text-xs font-normal text-muted">no recipe</span>}</td>
                <td>{money(p.price)}</td>
                {p.cost.total === 0 ? <td colSpan={6} className="pr-4 text-muted">Link a recipe or add time and packaging on Menu to see its cost.</td> : <>
                <td>{money(p.cost.ingredients)}</td><td>{money(p.cost.labor)} <span className="text-muted">({p.cost.laborMin}m)</span></td><td>{money(p.cost.overhead + p.cost.packaging)}</td>
                <td className="font-semibold">{money(p.cost.total)}</td>
                <td className={clsx("font-semibold", p.cost.margin != null && p.cost.margin < s.targetMarginPct ? "text-danger" : "text-success")}>{p.cost.margin != null ? `${p.cost.margin}%` : "—"}</td>
                <td className="pr-4">{money(p.cost.suggested)}</td></>}
              </tr>
            ))}</tbody>
          </table>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-4 text-sm">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Recipes</h2><Button size="sm" onClick={() => setRec({ name: "", yieldQty: 12, yieldUnit: "pieces", laborMin: 30, lines: [], notes: "" })}>New recipe</Button></div>
          <div className="divide-y divide-line">{(d?.recipes ?? []).map((r: any) => (
            <button key={r.id} onClick={() => setRec(r)} className="flex w-full items-start justify-between gap-3 py-2.5 text-left hover:bg-tint">
              <span><b>{r.name}</b><span className="block text-muted">Makes {r.yieldQty} {r.yieldUnit} · {r.laborMin} min{r.allergens.length ? ` · ${r.allergens.join(", ")}` : ""}</span>{r.problems.length > 0 && <span className="block text-danger">{r.problems[0]}</span>}</span>
              <span className="text-right"><b>{money(r.cost)}</b><span className="block text-muted">{r.perUnit != null ? `${money(r.perUnit)} each` : ""}</span></span>
            </button>
          ))}{!d?.recipes?.length && <p className="py-4 text-muted">No recipes yet. Paste one with &ldquo;New recipe&rdquo; → Read with AI.</p>}</div>
        </Card>
        <Card className="p-4 text-sm">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Ingredients</h2><Button size="sm" onClick={() => setIng({ name: "", purchaseQty: 1, purchaseUnit: "lb", purchasePrice: 0, gramsPerCup: null, allergens: [], stockQty: null, lowStockQty: null })}>Add ingredient</Button></div>
          <div className="divide-y divide-line">{(d?.ingredients ?? []).map((i: any) => (
            <button key={i.id} onClick={() => setIng(i)} className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-tint">
              <span><b>{i.name}</b> {i.allergens.map((a: string) => <Badge key={a}>{a}</Badge>)}<span className="block text-muted">{money(i.purchasePrice)} per {i.purchaseQty} {UNITS[i.purchaseUnit]?.label}{i.gramsPerCup ? ` · ${i.gramsPerCup} g/cup` : ""}</span></span>
              <span className="text-right text-muted">{i.stockQty != null ? <>{i.stockQty} {UNITS[i.purchaseUnit]?.label ?? i.purchaseUnit} on hand{i.lowStockQty != null && i.stockQty <= i.lowStockQty && <Badge tone="warning">low</Badge>}</> : ""}</span>
            </button>
          ))}</div>
        </Card>
      </div>
      {ing && <IngredientModal b={b} value={ing} onClose={() => setIng(null)} onSaved={() => { setIng(null); data.reload(); }} />}
      {rec && <RecipeModal b={b} value={rec} ingredients={d?.ingredients ?? []} recipes={d?.recipes ?? []} onClose={() => setRec(null)} onSaved={() => { setRec(null); data.reload(); }} />}
    </>
  );
}

function IngredientModal({ b, value, onClose, onSaved }: { b: string; value: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const { id, businessId: _b, createdAt: _c, ...body } = f;
    try { await api(id ? "PATCH" : "POST", id ? `${b}/bakery/ingredients/${id}` : `${b}/bakery/ingredients`, body); onSaved(); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Modal open onClose={onClose} title={f.id ? `Edit ${f.name}` : "New ingredient"}>
      <div className="space-y-4 text-sm">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="All-purpose flour" /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="You buy"><Input type="number" min={0} step="any" value={f.purchaseQty} onChange={(e) => setF({ ...f, purchaseQty: Number(e.target.value) })} /></Field>
          <Field label="Unit"><Select value={f.purchaseUnit} onChange={(e) => setF({ ...f, purchaseUnit: e.target.value })}>{UNIT_KEYS.map((u) => <option key={u} value={u}>{UNITS[u]!.label}</option>)}</Select></Field>
          <Field label="For $"><Input inputMode="decimal" value={dollarsForInput(f.purchasePrice)} onChange={(e) => setF({ ...f, purchasePrice: centsFromInput(e.target.value) })} /></Field>
        </div>
        <Field label="Grams per cup" hint="Lets recipes use cups for something you buy by weight (flour ≈ 120, sugar ≈ 200, butter ≈ 227)."><Input type="number" min={0} step="any" value={f.gramsPerCup ?? ""} onChange={(e) => setF({ ...f, gramsPerCup: e.target.value ? Number(e.target.value) : null })} /></Field>
        <fieldset><legend className="mb-2 font-medium">Allergens</legend><div className="flex flex-wrap gap-2">{MAJOR_ALLERGENS.map((a) => { const on = f.allergens.includes(a); return <button key={a} type="button" onClick={() => setF({ ...f, allergens: on ? f.allergens.filter((x: string) => x !== a) : [...f.allergens, a] })} className={clsx("h-8 rounded-full border px-3 text-xs capitalize", on ? "border-ink bg-ink text-white" : "border-line")}>{a}</button>; })}</div></fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`On hand (${f.purchaseUnit})`} hint="Leave empty to not track."><Input type="number" min={0} step="any" value={f.stockQty ?? ""} onChange={(e) => setF({ ...f, stockQty: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
          <Field label="Low at"><Input type="number" min={0} step="any" value={f.lowStockQty ?? ""} onChange={(e) => setF({ ...f, lowStockQty: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
        </div>
        <ErrorText error={error} />
        <div className="flex gap-2"><Button className="flex-1" onClick={save}>Save</Button>{f.id && <Button variant="secondary" onClick={async () => { try { await api("DELETE", `${b}/bakery/ingredients/${f.id}`); onSaved(); } catch (e) { setError(errMsg(e)); } }}><Trash2 size={14} /></Button>}</div>
      </div>
    </Modal>
  );
}

function RecipeModal({ b, value, ingredients, recipes, onClose, onSaved }: { b: string; value: any; ingredients: any[]; recipes: any[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<{ id?: string; name: string; yieldQty: number; yieldUnit: string; laborMin: number; lines: Line[]; notes: string }>({ id: value.id, name: value.name, yieldQty: value.yieldQty, yieldUnit: value.yieldUnit, laborMin: value.laborMin, lines: value.lines, notes: value.notes ?? "" });
  const [paste, setPaste] = useState("");
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = recipes.filter((r) => r.id !== f.id);
  const setLine = (i: number, l: Partial<Line>) => setF({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, ...l } : x)) });
  const read = async () => {
    setReading(true); setError(null);
    try { const r = (await api("POST", `${b}/bakery/recipes/import`, { text: paste })).draft; setF({ ...f, name: f.name || r.name, yieldQty: r.yieldQty, yieldUnit: r.yieldUnit, laborMin: r.laborMin || f.laborMin, lines: r.lines }); setPaste(""); }
    catch (e) { setError(errMsg(e)); } finally { setReading(false); }
  };
  const save = async () => {
    if (f.lines.some((l) => !l.ingredientId && !l.recipeId)) return setError("Pick an ingredient for every line (add new ones under Ingredients first).");
    const { id, ...body } = f;
    try { await api(id ? "PATCH" : "POST", id ? `${b}/bakery/recipes/${id}` : `${b}/bakery/recipes`, { ...body, lines: body.lines.map(({ name: _n, ...l }) => l) }); onSaved(); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <Modal open onClose={onClose} title={f.id ? `Edit ${f.name}` : "New recipe"} wide>
      <div className="space-y-4 text-sm">
        {!f.id && (
          <Card className="space-y-2 bg-tint p-3">
            <p className="font-medium">Paste a recipe and let AI fill it in</p>
            <Textarea value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"2 1/4 cups flour\n1 cup butter\n…"} />
            <Button size="sm" variant="secondary" disabled={paste.length < 10 || reading} onClick={read}><Sparkles size={14} /> {reading ? "Reading…" : "Read with AI"}</Button>
          </Card>
        )}
        <div className="grid grid-cols-4 gap-3">
          <div className="col-span-2"><Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div>
          <Field label="Makes"><Input type="number" min={0} step="any" value={f.yieldQty} onChange={(e) => setF({ ...f, yieldQty: Number(e.target.value) })} /></Field>
          <Field label="Of"><Input value={f.yieldUnit} onChange={(e) => setF({ ...f, yieldUnit: e.target.value })} placeholder="pieces" /></Field>
        </div>
        <Field label="Hands-on minutes per batch"><Input type="number" min={0} value={f.laborMin} onChange={(e) => setF({ ...f, laborMin: Number(e.target.value) })} className="w-32" /></Field>
        <div className="space-y-2">
          {f.lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_90px_110px_32px] items-center gap-2">
              <Select aria-label="Ingredient" value={l.recipeId ? `r:${l.recipeId}` : l.ingredientId ? `i:${l.ingredientId}` : ""} onChange={(e) => { const v = e.target.value; setLine(i, v.startsWith("r:") ? { recipeId: v.slice(2), ingredientId: null, unit: "batch" } : { ingredientId: v.slice(2), recipeId: null }); }}>
                <option value="">{l.name ? `Pick for "${l.name}"…` : "Pick…"}</option>
                <optgroup label="Ingredients">{ingredients.map((x) => <option key={x.id} value={`i:${x.id}`}>{x.name}</option>)}</optgroup>
                {others.length > 0 && <optgroup label="Sub-recipes">{others.map((x) => <option key={x.id} value={`r:${x.id}`}>{x.name}</option>)}</optgroup>}
              </Select>
              <Input aria-label="Amount" type="number" min={0} step="any" value={l.qty} onChange={(e) => setLine(i, { qty: Number(e.target.value) })} />
              <Select aria-label="Unit" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })}>{(l.recipeId ? ["batch", ...UNIT_KEYS, "pieces", "servings"] : UNIT_KEYS).map((u) => <option key={u} value={u}>{UNITS[u]?.label ?? u}</option>)}</Select>
              <button aria-label="Remove line" onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-tint"><Trash2 size={14} /></button>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => setF({ ...f, lines: [...f.lines, { ingredientId: null, qty: 1, unit: "cup" }] })}>+ Add line</Button>
        </div>
        <Field label="Notes"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <ErrorText error={error} />
        <div className="flex gap-2"><Button className="flex-1" onClick={save}>Save recipe</Button>{f.id && <Button variant="secondary" onClick={async () => { try { await api("DELETE", `${b}/bakery/recipes/${f.id}`); onSaved(); } catch (e) { setError(errMsg(e)); } }}><Trash2 size={14} /></Button>}</div>
      </div>
    </Modal>
  );
}
