"use client";
import clsx from "clsx";
import { Camera, Pill, Utensils } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, Empty, ErrorText, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { api, errMsg, uploadImage } from "@/lib/api";
import { toHHMM, toMin } from "@/lib/format";

/** Today's care board for boarding/daycare: every feeding and medication time, tick-off with who did it. */
export function CareBoard({ date }: { date: string }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const board = useApi(`${b}/care/board?date=${date}`);
  const [update, setUpdate] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const log = async (p: any, t: any, outcome: string) => {
    setError(null);
    try { await api("POST", `${b}/care/log`, { careItemId: t.careItemId, appointmentId: p.appointmentId, day: date, slot: t.slot, outcome }); board.reload(); } catch (e) { setError(errMsg(e)); }
  };
  const pets: any[] = board.data?.pets ?? [];
  return (
    <section className="mt-8">
      <h2 className="mb-3 font-semibold">Care today</h2>
      <ErrorText error={error ?? board.error} />
      {pets.length === 0 ? <Empty>No boarding or daycare guests today.</Empty> : (
        <div className="grid gap-3 md:grid-cols-2">
          {pets.map((p) => (
            <Card key={`${p.appointmentId}:${p.petId}`} className="space-y-2 p-4 text-sm">
              <div className="flex items-center justify-between">
                <p className="font-semibold">{p.pet} <span className="font-normal text-muted">· {p.owner}{p.checkOut ? ` · out ${p.checkOut}` : ""}</span></p>
                <Button size="sm" variant="secondary" onClick={() => setUpdate(p)}><Camera size={14} /> Update</Button>
              </div>
              {p.tasks.length === 0 && <p className="text-muted">No feeding or medication schedule. Add one on the client's page.</p>}
              {p.tasks.map((t: any) => (
                <div key={`${t.careItemId}:${t.slot}`} className={clsx("flex items-center justify-between rounded-lg px-2 py-1.5", t.log ? "bg-tint" : t.overdue ? "bg-danger-tint" : "")}>
                  <span className="flex items-center gap-2">{t.kind === "medication" ? <Pill size={14} /> : <Utensils size={14} />}<span className="w-12 font-mono">{toHHMM(t.slot)}</span>{t.name}{t.amount ? ` · ${t.amount}` : ""}{t.instructions ? <span className="text-muted"> ({t.instructions})</span> : null}</span>
                  {t.log ? <span className="text-xs text-muted">{t.log.outcome} by {t.log.byName}</span> : (
                    <span className="flex gap-1"><Button size="sm" onClick={() => log(p, t, "given")}>{t.kind === "medication" ? "Given" : "Fed"}</Button><Button size="sm" variant="ghost" onClick={() => log(p, t, t.kind === "medication" ? "refused" : "skipped")}>{t.kind === "medication" ? "Refused" : "Didn't eat"}</Button></span>
                  )}
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}
      {update && <DailyUpdate stay={update} onClose={() => setUpdate(null)} />}
    </section>
  );
}

function DailyUpdate({ stay, onClose }: { stay: any; onClose: () => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [photos, setPhotos] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`${stay.pet}'s daily update`}>
      {done ? <p className="text-center font-semibold text-success">Sent to {stay.owner}.</p> : (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-2">
            {photos.map((p) => <img key={p} src={p} alt="" className="size-16 rounded-lg object-cover" />)}
            <label className="grid size-16 cursor-pointer place-items-center rounded-lg border border-dashed border-line-strong text-xs text-muted">+ Photo<input type="file" accept="image/*" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setBusy(true); try { setPhotos([...photos, await uploadImage(`${b}/uploads`, f, "report_card")]); } catch (er) { setError(errMsg(er)); } finally { setBusy(false); } }} /></label>
          </div>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ate all breakfast, played fetch, napping now." />
          <ErrorText error={error} />
          <Button className="w-full" disabled={!photos.length || busy} onClick={async () => { try { await api("POST", `${b}/appointments/${stay.appointmentId}/daily-update`, { petId: stay.petId, photos, note }); setDone(true); } catch (e) { setError(errMsg(e)); } }}>Send update</Button>
        </div>
      )}
    </Modal>
  );
}

/** A pet's feeding and medication schedule (used during boarding). */
export function CareScheduleButton({ petId, petName }: { petId: string; petName: string }) {
  const { business, can } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [open, setOpen] = useState(false);
  const items = useApi(open ? `${b}/pets/${petId}/care` : null);
  const [f, setF] = useState({ kind: "feeding", name: "", amount: "", instructions: "", times: "07:30, 17:30" });
  const [error, setError] = useState<string | null>(null);
  if (!can("front") || !business.careTypes.some((c: string) => c === "boarding" || c === "daycare")) return null;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Care schedule</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`${petName}: feeding & medication`} wide>
        <div className="space-y-4 text-sm">
          {(items.data?.items ?? []).filter((i: any) => i.active).map((i: any) => (
            <div key={i.id} className="flex items-center justify-between rounded-lg bg-tint px-3 py-2">
              <span>{i.kind === "medication" ? "💊" : "🍽"} <span className="font-semibold">{i.name}</span> {i.amount} at {i.times.map(toHHMM).join(", ")}{i.instructions ? ` · ${i.instructions}` : ""}</span>
              <Button size="sm" variant="ghost" onClick={async () => { await api("PATCH", `${b}/care/${i.id}`, { active: false }); items.reload(); }}>Remove</Button>
            </div>
          ))}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="feeding">Feeding</option><option value="medication">Medication</option></Select></Field>
            <Field label="What"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={f.kind === "feeding" ? "Own kibble" : "Apoquel"} /></Field>
            <Field label="Amount"><Input value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder={f.kind === "feeding" ? "1 cup" : "16 mg"} /></Field>
            <Field label="Times" hint="24h, comma separated"><Input value={f.times} onChange={(e) => setF({ ...f, times: e.target.value })} /></Field>
          </div>
          <Field label="Instructions"><Input value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} placeholder="Hide pill in cheese" /></Field>
          <ErrorText error={error} />
          <Button disabled={!f.name} onClick={async () => { setError(null); try { await api("POST", `${b}/pets/${petId}/care`, { ...f, times: f.times.split(/[,\s]+/).filter(Boolean).map(toMin) }); setF({ ...f, name: "", amount: "", instructions: "" }); items.reload(); } catch (e) { setError(errMsg(e)); } }}>Add</Button>
        </div>
      </Modal>
    </>
  );
}
