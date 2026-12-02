"use client";
import { words } from "@/lib/words";
import { useState } from "react";
import { BakeryItemEditor } from "@/components/bakery-item-editor";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Textarea } from "@/components/ui";
import { api, errMsg, uploadImage } from "@/lib/api";
import { centsFromInput, DOG_LABEL, dollarsForInput, FREQ_LABEL, money, SIZES } from "@/lib/format";

const blank = (careType: string) => ({ careType, frequency: careType === "scoop" ? "weekly" : null, name: "", description: "", category: careType === "scoop" ? "Yard service" : careType === "rental" ? "Rentals" : careType === "event" ? "Decor" : "Services", stock: 1, photoUrl: null, materials: [], price: { small: 0, medium: 0, large: 0, giant: 0 }, duration: { small: 60, medium: 60, large: 75, giant: 90 }, bufferMin: 0, isAddon: false, bookableOnline: true, active: true, staffIds: [] as string[] });

export default function Services() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/services`);
  const team = useApi(`${b}/team`);
  const [edit, setEdit] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    const { id, createdAt: _c, businessId: _b, sort: _s, ...body } = edit;
    try {
      await (id ? api("PATCH", `${b}/services/${id}`, body) : api("POST", `${b}/services`, body));
      setEdit(null); list.reload();
    } catch (e) { setError(errMsg(e)); }
  };
  const rows: any[] = list.data?.services ?? [];
  const staff: any[] = team.data?.staff ?? [];
  return (
    <>
      <PageHeader title={business.industry === "baking" ? "Menu" : business.careTypes.includes("event") ? "Catalog" : business.careTypes.includes("rental") ? "Rentals" : "Services"} sub={business.industry === "baking" ? "What customers can order. Options change the price; a daily limit stops orders once you're full. Link a recipe to see what each item costs you." : business.careTypes.includes("event") ? "Starting prices for quotes and set items customers can book. Quote-only items don't show on your booking page." : business.careTypes.includes("rental") ? "Priced per day. Stock is how many of each you own; customers can only book what's free on their date." : words(business.industry).pets ? "Grooming is priced by pet size, boarding per night, daycare per day, yard service per visit by number of dogs." : `Priced per visit by ${words(business.industry).unitsLabel.toLowerCase()}: ${words(business.industry).tiers.map((t) => t.label).join(" / ")}.`} actions={business.careTypes.map((ct: string) => <Button key={ct} variant="secondary" onClick={() => setEdit(business.industry === "baking" ? { ...blank(ct), category: "Cakes", options: [], rules: [], dailyLimit: 0, recipeQty: 1, laborMin: 0, packagingCost: 0 } : blank(ct))} className={ct === "rental" || ct === "event" ? "" : "capitalize"}>Add {ct === "rental" ? "a rental" : ct === "event" ? "an item" : ct}</Button>)} />
      <ErrorText error={list.error} />
      {business.careTypes.map((ct: string) => (
        <section key={ct} className="mb-6">
          {business.careTypes.length > 1 && business.industry !== "baking" && <h2 className="mb-2 font-semibold capitalize">{ct === "event" ? "Decor and installs" : ct === "rental" ? "Rentals" : ct}</h2>}
          <Card className="divide-y divide-line text-sm">
            {rows.filter((s) => s.careType === ct).map((s) => (
              <button key={s.id} onClick={() => { setError(null); setEdit({ ...s }); }} className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-tint">
                <span><span className="font-semibold">{s.name}</span> {s.isAddon && <Badge>add-on</Badge>} {!s.active && <Badge tone="danger">off</Badge>} {!s.bookableOnline && <Badge>staff only</Badge>}
                  {s.staffIds.length > 0 && <span className="ml-2 text-muted">{s.staffIds.map((id: string) => staff.find((x) => x.id === id)?.name).filter(Boolean).join(", ")}</span>}
                </span>
                <span className="text-muted">{business.industry === "baking" ? `${s.customQuote ? "custom quote" : `from ${money(s.price.medium)}`}${s.options?.length ? ` · ${s.options.length} options` : ""}${s.dailyLimit ? ` · ${s.dailyLimit}/day` : ""}${s.subscribable ? " · weekly" : ""}` : ct === "event" ? `${money(s.price.medium)}${s.bookableOnline ? "" : " · quote only"}${s.materials?.length ? ` · ${s.materials.length} supplies` : ""}` : ct === "rental" ? `${money(s.price.medium)}/day · ${s.stock} owned` : <>{ct === "scoop" && s.frequency ? `${FREQ_LABEL[s.frequency]} · ` : ""}{SIZES.map((z) => money(s.price[z])).join(" / ")}{ct === "scoop" ? " for 1–4 dogs" : ""}{ct === "grooming" ? ` · ${s.duration.small}–${s.duration.giant} min` : ""}</>}</span>
              </button>
            ))}
          </Card>
        </section>
      ))}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${edit.name}` : edit?.careType === "event" ? "New item" : edit?.careType === "rental" ? "New rental" : `New ${edit?.careType} service`} wide>
        {edit && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="Category"><Input value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} /></Field>
            </div>
            <Field label="Description"><Textarea value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            {edit.careType === "event" && business.industry === "baking" ? (
              <div className="space-y-3">
                <BakeryItemEditor b={b} edit={edit} setEdit={setEdit} />
                <Field label="Photo"><div className="flex items-center gap-3">{edit.photoUrl && <img src={edit.photoUrl} alt="" className="size-14 rounded-lg object-cover" />}<input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; try { setEdit({ ...edit, photoUrl: await uploadImage(`${b}/uploads`, f, "business_photo") }); } catch (err) { setError(errMsg(err)); } }} /></div></Field>
              </div>
            ) : edit.careType === "event" ? (
              <div className="space-y-3">
                <Field label="Price $" hint="The starting price on quotes, and the price for set items booked online."><Input inputMode="decimal" value={dollarsForInput(edit.price.medium)} onChange={(e) => { const v = centsFromInput(e.target.value); setEdit({ ...edit, price: { small: v, medium: v, large: v, giant: v } }); }} /></Field>
                <Field label="Supplies one of these uses" hint={'One per line, like "40 × 11 in latex balloon, blush". Builds your shopping list on Jobs.'}>
                  <Textarea value={(edit.materials ?? []).map((m: any) => `${m.quantity} × ${m.item}`).join("\n")} onChange={(e) => setEdit({ ...edit, materials: e.target.value.split("\n").map((l) => l.match(/^\s*(\d+(?:\.\d+)?)\s*[x×*]?\s*(.+)$/i)).filter(Boolean).map((m) => ({ quantity: Number(m![1]), item: m![2]!.trim() })) })} />
                </Field>
                <Field label="Photo"><div className="flex items-center gap-3">{edit.photoUrl && <img src={edit.photoUrl} alt="" className="size-14 rounded-lg object-cover" />}<input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; try { setEdit({ ...edit, photoUrl: await uploadImage(`${b}/uploads`, f, "business_photo") }); } catch (err) { setError(errMsg(err)); } }} /></div></Field>
              </div>
            ) : edit.careType === "rental" ? (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Price per day $"><Input inputMode="decimal" value={dollarsForInput(edit.price.medium)} onChange={(e) => { const v = centsFromInput(e.target.value); setEdit({ ...edit, price: { small: v, medium: v, large: v, giant: v } }); }} /></Field>
                <Field label="How many you own"><Input type="number" min={0} value={edit.stock} onChange={(e) => setEdit({ ...edit, stock: Math.max(0, Number(e.target.value)) })} /></Field>
                <Field label="Photo" hint="Shown on your website and booking page.">
                  <div className="flex items-center gap-3">
                    {edit.photoUrl && <img src={edit.photoUrl} alt="" className="size-14 rounded-lg object-cover" />}
                    <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; try { setEdit({ ...edit, photoUrl: await uploadImage(`${b}/uploads`, f, "business_photo") }); } catch (err) { setError(errMsg(err)); } }} />
                  </div>
                </Field>
              </div>
            ) : (
            <div className="grid grid-cols-4 gap-3">
              {SIZES.map((z) => (
                <Field key={z} label={edit.careType === "scoop" ? `${DOG_LABEL[z]} $` : `${z[0]!.toUpperCase()}${z.slice(1)} $`}><Input inputMode="decimal" value={dollarsForInput(edit.price[z])} onChange={(e) => setEdit({ ...edit, price: { ...edit.price, [z]: centsFromInput(e.target.value) } })} /></Field>
              ))}
              {edit.careType === "grooming" && SIZES.map((z) => (
                <Field key={`d${z}`} label={`${z} min`}><Input type="number" min={5} value={edit.duration[z]} onChange={(e) => setEdit({ ...edit, duration: { ...edit.duration, [z]: Number(e.target.value) } })} /></Field>
              ))}
            </div>
            )}
            {edit.careType === "grooming" && (
              <>
                <Field label="Clean-up time after (minutes)"><Input type="number" min={0} max={240} value={edit.bufferMin} onChange={(e) => setEdit({ ...edit, bufferMin: Number(e.target.value) })} /></Field>
                <Field label="Who does it" hint="Leave all unticked for anyone">
                  <div className="flex flex-wrap gap-3">{staff.map((s) => (
                    <label key={s.id} className="flex items-center gap-1.5"><input type="checkbox" checked={edit.staffIds.includes(s.id)} onChange={(e) => setEdit({ ...edit, staffIds: e.target.checked ? [...edit.staffIds, s.id] : edit.staffIds.filter((x: string) => x !== s.id) })} />{s.name}</label>
                  ))}</div>
                </Field>
              </>
            )}
            {edit.careType === "scoop" && (
              <Field label="How often" hint="Each extra dog past 4 adds the 3→4 dog difference.">
                <Select value={edit.frequency ?? ""} onChange={(e) => setEdit({ ...edit, frequency: e.target.value || null })}>
                  {Object.entries(FREQ_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
            )}
            <div className="flex flex-wrap gap-5">
              <label className="flex items-center gap-2"><input type="checkbox" checked={edit.isAddon} onChange={(e) => setEdit({ ...edit, isAddon: e.target.checked })} /> Add-on</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={edit.bookableOnline} onChange={(e) => setEdit({ ...edit, bookableOnline: e.target.checked })} /> Bookable online</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active</label>
            </div>
            <ErrorText error={error} />
            <Button className="w-full" onClick={save}>{edit.careType === "rental" ? "Save rental" : edit.careType === "event" ? "Save item" : "Save service"}</Button>
          </div>
        )}
      </Modal>
    </>
  );
}
