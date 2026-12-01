"use client";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

/** Agreements & waivers customers sign online before booking. */
export default function Forms() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/agreements`);
  const [edit, setEdit] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    const body = { title: edit.title, body: edit.body, requiredFor: edit.requiredFor, active: edit.active };
    try { await (edit.id ? api("PATCH", `${b}/agreements/${edit.id}`, body) : api("POST", `${b}/agreements`, body)); setEdit(null); list.reload(); } catch (e) { setError(errMsg(e)); }
  };
  const rows: any[] = list.data?.agreements ?? [];
  return (
    <>
      <PageHeader title="Agreements & waivers" sub="Required ones must be signed before a customer can book that service online. Changing the wording asks everyone to sign again." actions={<Button onClick={() => setEdit({ title: "", body: "", requiredFor: business.careTypes, active: true })}>New agreement</Button>} />
      {rows.length === 0 ? <Empty>No agreements yet. Most groomers use a grooming waiver (matting, senior pets, behavior) and a vaccine policy.</Empty> : (
        <Card className="divide-y divide-line text-sm">{rows.map((a) => (
          <button key={a.id} onClick={() => setEdit(a)} className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-tint">
            <span className="font-semibold">{a.title} {!a.active && <Badge>off</Badge>}</span>
            <span className="text-muted">{a.requiredFor.length ? `Required for ${a.requiredFor.join(", ")}` : "Optional"} · v{a.version} · {a.signatures} signed</span>
          </button>
        ))}</Card>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit agreement" : "New agreement"} wide>
        {edit && <div className="space-y-3 text-sm">
          <Field label="Title"><Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="Grooming waiver" /></Field>
          <Field label="Text"><Textarea rows={10} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
          <Field label="Required before booking"><div className="flex flex-wrap gap-3">{business.careTypes.map((c: string) => <label key={c} className="flex items-center gap-1.5 capitalize"><input type="checkbox" checked={edit.requiredFor.includes(c)} onChange={(e) => setEdit({ ...edit, requiredFor: e.target.checked ? [...edit.requiredFor, c] : edit.requiredFor.filter((x: string) => x !== c) })} />{c === "scoop" ? "yard service" : c}</label>)}</div></Field>
          <label className="flex items-center gap-2"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active</label>
          <ErrorText error={error} />
          <Button className="w-full" disabled={!edit.title || !edit.body} onClick={save}>Save</Button>
        </div>}
      </Modal>
    </>
  );
}
