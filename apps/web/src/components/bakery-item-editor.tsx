"use client";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useApi } from "@/components/business";
import { Button, Field, Input, Select } from "@/components/ui";
import { centsFromInput, dollarsForInput, money } from "@/lib/format";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "x";

/** Bakery fields on a menu item: options with prices, combos you don't make, daily limit, recipe and costs. */
export function BakeryItemEditor({ b, edit, setEdit }: { b: string; edit: any; setEdit: (v: any) => void }) {
  const cost = useApi(`${b}/bakery/costing`);
  const groups: any[] = edit.options ?? [];
  const rules: any[] = edit.rules ?? [];
  const setGroups = (g: any[]) => setEdit({ ...edit, options: g });
  const setGroup = (i: number, patch: any) => setGroups(groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const product = (cost.data?.products ?? []).find((p: any) => p.id === edit.id);
  const label = (g: string, c: string) => { const G = groups.find((x) => x.key === g); return `${G?.name ?? g}: ${G?.choices.find((x: any) => x.key === c)?.label ?? c}`; };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Base price $"><Input inputMode="decimal" value={dollarsForInput(edit.price.medium)} onChange={(e) => { const v = centsFromInput(e.target.value); setEdit({ ...edit, price: { small: v, medium: v, large: v, giant: v } }); }} /></Field>
        <Field label="Most per day" hint="0 = no limit"><Input type="number" min={0} value={edit.dailyLimit ?? 0} onChange={(e) => setEdit({ ...edit, dailyLimit: Math.max(0, Number(e.target.value)) })} /></Field>
        <Field label="Net weight" hint="For labels, e.g. 12 oz"><Input value={edit.netWeight ?? ""} onChange={(e) => setEdit({ ...edit, netWeight: e.target.value || null })} /></Field>
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!edit.customQuote} onChange={(e) => setEdit({ ...edit, customQuote: e.target.checked })} /> Custom: customers request a quote</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!edit.subscribable} onChange={(e) => setEdit({ ...edit, subscribable: e.target.checked })} /> Offer weekly pickup</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!edit.isAddon} onChange={(e) => setEdit({ ...edit, isAddon: e.target.checked })} /> Add-on</label>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between"><p className="font-medium">Options</p><Button size="sm" variant="secondary" onClick={() => setGroups([...groups, { key: `opt${groups.length + 1}`, name: "", required: true, multi: false, choices: [{ key: "a", label: "", price: 0, servings: null }] }])}><Plus size={13} /> Add an option</Button></div>
        {groups.map((g, i) => (
          <div key={i} className="space-y-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="Option name" placeholder="Flavor" value={g.name} onChange={(e) => setGroup(i, { name: e.target.value, key: g.choices.length && edit.id ? g.key : slug(e.target.value) })} className="max-w-48" />
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={g.required} onChange={(e) => setGroup(i, { required: e.target.checked })} /> Required</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={g.multi} onChange={(e) => setGroup(i, { multi: e.target.checked })} /> Pick several</label>
              <button aria-label="Remove option" className="ml-auto text-muted" onClick={() => setEdit({ ...edit, options: groups.filter((_, j) => j !== i), rules: rules.filter((r) => r.if.group !== g.key && r.block.group !== g.key) })}><Trash2 size={14} /></button>
            </div>
            {g.choices.map((c: any, k: number) => (
              <div key={k} className="flex items-center gap-2">
                <Input aria-label="Choice" placeholder="Chocolate" value={c.label} onChange={(e) => setGroup(i, { choices: g.choices.map((x: any, j: number) => (j === k ? { ...x, label: e.target.value, key: edit.id && x.label ? x.key : slug(e.target.value) } : x)) })} />
                <Input aria-label="Extra $" placeholder="+$0" inputMode="decimal" value={dollarsForInput(c.price)} onChange={(e) => setGroup(i, { choices: g.choices.map((x: any, j: number) => (j === k ? { ...x, price: centsFromInput(e.target.value) } : x)) })} className="w-24" />
                <Input aria-label="Serves" placeholder="Serves" type="number" min={0} value={c.servings ?? ""} onChange={(e) => setGroup(i, { choices: g.choices.map((x: any, j: number) => (j === k ? { ...x, servings: Number(e.target.value) || null } : x)) })} className="w-24" />
                <button aria-label="Remove choice" className="text-muted" disabled={g.choices.length < 2} onClick={() => setGroup(i, { choices: g.choices.filter((_: any, j: number) => j !== k) })}><Trash2 size={14} /></button>
              </div>
            ))}
            <button className="text-xs underline" onClick={() => setGroup(i, { choices: [...g.choices, { key: `c${g.choices.length + 1}`, label: "", price: 0, servings: null }] })}>+ Add a choice</button>
          </div>
        ))}
      </div>

      {groups.length > 1 && (
        <div className="space-y-2">
          <p className="font-medium">Combinations you don&apos;t make</p>
          {rules.map((r, i) => <div key={i} className="flex items-center justify-between rounded-lg bg-tint px-3 py-1.5"><span>{label(r.if.group, r.if.choice)} → no {label(r.block.group, r.block.choice)}</span><button aria-label="Remove" onClick={() => setEdit({ ...edit, rules: rules.filter((_, j) => j !== i) })}><Trash2 size={13} /></button></div>)}
          <RuleAdder groups={groups} onAdd={(r) => setEdit({ ...edit, rules: [...rules, r] })} />
        </div>
      )}

      <div className="space-y-2 rounded-xl bg-tint p-3">
        <p className="font-medium">Recipe and cost</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Recipe"><Select value={edit.recipeId ?? ""} onChange={(e) => setEdit({ ...edit, recipeId: e.target.value || null })}><option value="">None</option>{(cost.data?.recipes ?? []).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
          <Field label={`How many ${(cost.data?.recipes ?? []).find((r: any) => r.id === edit.recipeId)?.yieldUnit ?? "units"} one uses`} hint={(() => { const r = (cost.data?.recipes ?? []).find((x: any) => x.id === edit.recipeId); return r ? `The recipe makes ${r.yieldQty} ${r.yieldUnit}` : undefined; })()}><Input type="number" min={0} step="any" value={edit.recipeQty ?? 1} onChange={(e) => setEdit({ ...edit, recipeQty: Number(e.target.value) || 1 })} /></Field>
          <Field label="Hands-on minutes"><Input type="number" min={0} value={edit.laborMin ?? 0} onChange={(e) => setEdit({ ...edit, laborMin: Number(e.target.value) })} /></Field>
          <Field label="Packaging $"><Input inputMode="decimal" value={dollarsForInput(edit.packagingCost ?? 0)} onChange={(e) => setEdit({ ...edit, packagingCost: centsFromInput(e.target.value) })} /></Field>
        </div>
        {product?.cost && <p className="text-muted">Costs {money(product.cost.total)} to make · {product.cost.margin ?? 0}% margin at {money(edit.price.medium)} · suggested {money(product.cost.suggested)} (saved values)</p>}
      </div>
    </div>
  );
}

function RuleAdder({ groups, onAdd }: { groups: any[]; onAdd: (r: any) => void }) {
  const opts = groups.flatMap((g) => g.choices.map((c: any) => ({ v: `${g.key}|${c.key}`, l: `${g.name}: ${c.label}` })));
  const [a, setA] = useState("");
  const [z, setZ] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={a} onChange={(e) => setA(e.target.value)} className="max-w-56"><option value="">With…</option>{opts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</Select>
      <span>don&apos;t offer</span>
      <Select value={z} onChange={(e) => setZ(e.target.value)} className="max-w-56"><option value="">…</option>{opts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</Select>
      <Button size="sm" variant="secondary" onClick={() => { if (!a || !z || a.split("|")[0] === z.split("|")[0]) return; const [g1, c1] = a.split("|"), [g2, c2] = z.split("|"); onAdd({ if: { group: g1, choice: c1 }, block: { group: g2, choice: c2 } }); setA(""); setZ(""); }}>Add</Button>
    </div>
  );
}
