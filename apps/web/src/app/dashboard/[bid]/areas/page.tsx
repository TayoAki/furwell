"use client";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { RouteMap } from "@/components/RouteMap";
import { Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { WEEKDAYS } from "@/lib/format";

const blank = { name: "", color: "#2563eb", weekdays: [] as number[], zips: "", centerAddress: "", radiusKm: "", staffId: "", active: true };

/** Service areas: which ZIPs or radius the vans cover, on which days, and who covers them. */
export default function Areas() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const zones = useApi(`${b}/zones`);
  const team = useApi(`${b}/team`);
  const [edit, setEdit] = useState<(typeof blank & { id?: string }) | null>(null);
  const [check, setCheck] = useState("");
  const [result, setResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows: any[] = zones.data?.zones ?? [];
  const staff: any[] = team.data?.staff ?? [];

  const open = (z?: any) => {
    setError(null);
    setEdit(z ? { id: z.id, name: z.name, color: z.color, weekdays: z.weekdays, zips: z.zips.join(", "), centerAddress: "", radiusKm: z.radiusKm?.toString() ?? "", staffId: z.staffId ?? "", active: z.active } : { ...blank });
  };
  const save = async () => {
    if (!edit) return;
    setError(null);
    const body = {
      name: edit.name, color: edit.color, weekdays: edit.weekdays, active: edit.active,
      zips: edit.zips.split(/[\s,]+/).map((z) => z.trim()).filter(Boolean),
      ...(edit.centerAddress ? { centerAddress: edit.centerAddress } : {}),
      radiusKm: edit.radiusKm ? Number(edit.radiusKm) : null,
      staffId: edit.staffId || null,
    };
    try {
      await (edit.id ? api("PATCH", `${b}/zones/${edit.id}`, body) : api("POST", `${b}/zones`, body));
      setEdit(null); zones.reload();
    } catch (e) { setError(errMsg(e)); }
  };
  const test = async () => {
    setResult(null);
    try { setResult(await api("GET", `${b}/coverage?${/^\d{5}$/.test(check.trim()) ? `zip=${check.trim()}` : `address=${encodeURIComponent(check)}`}`)); } catch (e) { setError(errMsg(e)); }
  };

  return (
    <>
      <PageHeader title="Service areas" sub="Customers can only book days you're in their area. With no areas, you go everywhere every day." actions={<Button onClick={() => open()}>Add area</Button>} />
      <ErrorText error={zones.error ?? error} />
      {rows.some((z) => z.centerLat != null) && (
        <RouteMap className="mb-6 h-[340px]" circles={rows.filter((z) => z.centerLat != null && z.radiusKm).map((z) => ({ lat: z.centerLat, lng: z.centerLng, radiusKm: z.radiusKm, color: z.color, title: `${z.name}: ${z.weekdays.map((d: number) => WEEKDAYS[d]).join(", ") || "every day"}` }))} />
      )}
      {rows.length === 0 ? <Empty>No areas yet. Add one per route day, e.g. “North: Tuesdays, ZIPs 78758, 78753”.</Empty> : (
        <Card className="divide-y divide-line text-sm">
          {rows.map((z) => (
            <button key={z.id} onClick={() => open(z)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-tint">
              <span className="flex items-center gap-2"><span className="size-3 rounded-full" style={{ background: z.color }} /><span className="font-semibold">{z.name}</span>{!z.active && <span className="text-muted">(off)</span>}</span>
              <span className="text-right text-muted">
                {z.weekdays.length ? z.weekdays.map((d: number) => WEEKDAYS[d]).join(", ") : "Every day"}
                {" · "}{[z.zips.length ? `${z.zips.length} ZIP${z.zips.length > 1 ? "s" : ""}` : null, z.radiusKm ? `${z.radiusKm} km radius` : null].filter(Boolean).join(" + ")}
                {z.staffId ? ` · ${staff.find((s) => s.id === z.staffId)?.name ?? ""}` : ""}
              </span>
            </button>
          ))}
        </Card>
      )}

      <Card className="mt-6 flex flex-wrap items-end gap-3 p-4 text-sm">
        <div className="min-w-64 flex-1"><Field label="Check an address or ZIP"><Input value={check} onChange={(e) => setCheck(e.target.value)} placeholder="123 Main St, Austin or 78758" /></Field></div>
        <Button variant="secondary" disabled={!check.trim()} onClick={test}>Check</Button>
        {result && <p className="w-full">{result.served ? `Covered${result.zones.length ? ` by ${result.zones.map((z: any) => z.name).join(", ")}` : ""} on ${result.weekdays.map((d: number) => WEEKDAYS[d]).join(", ")}.` : result.located || /^\d{5}$/.test(check.trim()) ? "Not in any of your areas." : "Couldn't find that address on the map. Try the ZIP, or add a Mapbox key to look up addresses."}</p>}
      </Card>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${edit.name}` : "New service area"} wide>
        {edit && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2"><Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="North Austin" /></Field></div>
              <Field label="Color"><Input type="color" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value })} /></Field>
            </div>
            <Field label="Days you're in this area" hint="None ticked = every day">
              <div className="flex flex-wrap gap-2">{WEEKDAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1.5"><input type="checkbox" checked={edit.weekdays.includes(i)} onChange={(e) => setEdit({ ...edit, weekdays: e.target.checked ? [...edit.weekdays, i].sort() : edit.weekdays.filter((x) => x !== i) })} />{d}</label>
              ))}</div>
            </Field>
            <Field label="ZIP codes" hint="Comma or space separated"><Input value={edit.zips} onChange={(e) => setEdit({ ...edit, zips: e.target.value })} placeholder="78758, 78753" /></Field>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2"><Field label="…or a circle around an address" hint={edit.id ? "Leave blank to keep the current center" : "Needs a Mapbox key on the API to look up addresses"}><Input value={edit.centerAddress} onChange={(e) => setEdit({ ...edit, centerAddress: e.target.value })} placeholder="Your shop or a neighborhood" /></Field></div>
              <Field label="Radius (km)"><Input inputMode="decimal" value={edit.radiusKm} onChange={(e) => setEdit({ ...edit, radiusKm: e.target.value })} /></Field>
            </div>
            <Field label="Default groomer / tech" hint="New plans and bookings here go on their route">
              <Select value={edit.staffId} onChange={(e) => setEdit({ ...edit, staffId: e.target.value })}><option value="">Anyone</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}{s.vehicle ? ` (${s.vehicle})` : ""}</option>)}</Select>
            </Field>
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active</label>
            <ErrorText error={error} />
            <div className="flex gap-2">
              <Button className="flex-1" disabled={!edit.name} onClick={save}>Save area</Button>
              {edit.id && <Button variant="danger" onClick={async () => { await api("DELETE", `${b}/zones/${edit.id}`); setEdit(null); zones.reload(); }}>Delete</Button>}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
