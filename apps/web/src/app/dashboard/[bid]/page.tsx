"use client";
import { PhoneOrder } from "@/components/bakery-phone-order";
import { EventPhoneBooking, RentalPhoneBooking } from "@/components/phone-booking";
import { words } from "@/lib/words";
import { CheckoutModal, ReportCardModal } from "@/components/visit-tools";
import Link from "next/link";
import { addDaysIso } from "@furwell/core";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, statusTone, Textarea } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { longDate, money, STATUS_LABEL, timeIn, todayIn } from "@/lib/format";

const START = 7 * 60, END = 20 * 60, PX = 1.1; // timeline: 7am–8pm

const localMinutes = (iso: string, tz: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
};

const NEXT: Record<string, { status: string; label: string }[]> = {
  requested: [{ status: "confirmed", label: "Confirm" }],
  confirmed: [{ status: "checked_in", label: "Check in" }, { status: "no_show", label: "No-show" }],
  checked_in: [{ status: "in_progress", label: "Start" }, { status: "ready", label: "Ready for pickup" }],
  in_progress: [{ status: "ready", label: "Ready for pickup" }, { status: "completed", label: "Complete" }],
  ready: [{ status: "completed", label: "Picked up" }],
};

export default function Calendar() {
  const { business, can } = useBusiness();
  const tz = business.timezone;
  const [date, setDate] = useState(() => todayIn(tz));
  const cal = useApi(`/businesses/${business.id}/calendar?date=${date}`);
  const [open, setOpen] = useState<any | null>(null);
  const [booking, setBooking] = useState(false);
  const bake = business.industry === "baking";
  const [phone, setPhone] = useState<"rental" | "event" | "order" | null>(null);
  const appts: any[] = cal.data?.appointments ?? [];
  const grooming = appts.filter((a) => a.careType === "grooming" && a.status !== "cancelled");
  const stays = appts.filter((a) => (a.careType === "boarding" || a.careType === "daycare") && a.status !== "cancelled");
  const yard = appts.filter((a) => a.careType === "scoop" && a.status !== "cancelled" && a.status !== "skipped");
  const rentals = appts.filter((a) => a.careType === "rental" && a.status !== "cancelled");
  const events = appts.filter((a) => a.careType === "event" && a.status !== "cancelled");
  const bookable = business.careTypes.filter((c: string) => c !== "scoop" && c !== "rental" && c !== "event");
  const staff: any[] = cal.data?.staff ?? [];

  return (
    <>
      <PageHeader
        title={longDate(date)}
        sub={[
          business.careTypes.includes("grooming") && `${grooming.length} grooming`,
          business.careTypes.includes("boarding") && `${stays.filter((s) => s.careType === "boarding").length} boarding`,
          business.careTypes.includes("daycare") && `${stays.filter((s) => s.careType === "daycare").length} daycare`,
          business.careTypes.includes("scoop") && `${yard.length} ${words(business.industry).pets ? "yard" : ""} visit${yard.length === 1 ? "" : "s"}`.replace("  ", " "),
          business.industry === "baking" && `${events.length} order${events.length === 1 ? "" : "s"} for pickup or delivery`,
          business.careTypes.includes("event") && business.industry !== "baking" && `${events.filter((a) => !a.parentId).length} install${events.filter((a) => !a.parentId).length === 1 ? "" : "s"} · ${events.filter((a) => a.parentId).length} takedown${events.filter((a) => a.parentId).length === 1 ? "" : "s"}`,
          business.careTypes.includes("rental") && `${rentals.filter((a) => a.checkIn === date).length} drop-offs · ${rentals.filter((a) => a.checkOut === date).length} pickups`,
        ].filter(Boolean).join(" · ")}
        actions={
          <>
            <Button variant="secondary" size="sm" aria-label="Previous day" onClick={() => setDate(addDaysIso(date, -1))}><ChevronLeft size={16} /></Button>
            <Button variant="secondary" size="sm" onClick={() => setDate(todayIn(tz))}>Today</Button>
            <Button variant="secondary" size="sm" aria-label="Next day" onClick={() => setDate(addDaysIso(date, 1))}><ChevronRight size={16} /></Button>
            <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-8 w-40" />
            {can("front") && bookable.length > 0 && <Button size="sm" onClick={() => setBooking(true)}><Plus size={16} /> New booking</Button>}
            {can("front") && business.careTypes.includes("event") && <Button size="sm" className="whitespace-nowrap" onClick={() => setPhone(business.industry === "baking" ? "order" : "event")}><Plus size={16} /> {business.industry === "baking" ? "New order" : "New job"}</Button>}
            {can("front") && business.careTypes.includes("rental") && <Button size="sm" variant={business.careTypes.includes("event") ? "secondary" : undefined} className="whitespace-nowrap" onClick={() => setPhone("rental")}><Plus size={16} /> New rental</Button>}
          </>
        }
      />
      <ErrorText error={cal.error} />

      {business.careTypes.includes("grooming") && (
        <Card className="overflow-x-auto">
          <div className="flex min-w-max">
            <div className="w-16 shrink-0 border-r border-line pt-10">
              {Array.from({ length: (END - START) / 60 }, (_, i) => (
                <div key={i} style={{ height: 60 * PX }} className="pr-2 text-right text-xs text-muted">{((START / 60 + i) % 12) || 12}{START / 60 + i < 12 ? "am" : "pm"}</div>
              ))}
            </div>
            {staff.map((s) => (
              <div key={s.id} className="w-56 shrink-0 border-r border-line last:border-r-0">
                <div className="flex h-10 items-center gap-2 border-b border-line px-3 text-sm font-semibold">
                  <span className="size-2.5 rounded-full" style={{ background: s.color }} /> {s.name}
                </div>
                <div className="relative" style={{ height: (END - START) * PX }}>
                  {Array.from({ length: (END - START) / 60 }, (_, i) => <div key={i} className="absolute inset-x-0 border-t border-line/60" style={{ top: i * 60 * PX }} />)}
                  {grooming.filter((a) => a.staffId === s.id).map((a) => {
                    const top = (localMinutes(a.startsAt, tz) - START) * PX;
                    const h = Math.max(28, ((Date.parse(a.endsAt) - Date.parse(a.startsAt)) / 60000) * PX);
                    return (
                      <button key={a.id} onClick={() => setOpen(a)} style={{ top, height: h, backgroundColor: `color-mix(in srgb, ${s.color} 9%, white)`, borderColor: `color-mix(in srgb, ${s.color} 38%, white)` }}
                        className={clsx("absolute inset-x-1 overflow-hidden rounded-md border p-1.5 text-left text-xs transition hover:brightness-[0.97]", a.status === "completed" && "opacity-60")}>
                        <p className="font-semibold">{timeIn(a.startsAt, tz)} · {a.pets.map((p: any) => p.name).join(", ")}</p>
                        <p className="truncate text-muted">{a.client?.firstName} {a.client?.lastName} · {a.items.map((i: any) => i.name).filter((n: string, i: number, arr: string[]) => arr.indexOf(n) === i).join(", ")}</p>
                        {a.status !== "confirmed" && <p className="mt-0.5 font-semibold">{STATUS_LABEL[a.status]}</p>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {staff.length === 0 && <p className="p-10 text-sm text-muted">Add a groomer in Team to see their column.</p>}
          </div>
        </Card>
      )}

      {yard.length > 0 && (
        <Card className="mt-6 divide-y divide-line">
          <div className="flex items-center justify-between px-4 py-3"><h2 className="font-semibold">Yard visits</h2><Link href={`/dashboard/${business.id}/routes?date=${date}`} className="text-sm underline">Open routes</Link></div>
          {yard.map((a) => (
            <button key={a.id} onClick={() => setOpen(a)} className="flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-tint">
              <span><span className="font-semibold">{a.client?.firstName} {a.client?.lastName}</span> · {a.client?.address ?? "No address"}</span>
              <span className="flex items-center gap-3 text-muted">{a.staff?.name ?? "Unassigned"} · {words(business.industry).units(a.petCount)}<Badge tone={statusTone(a.status)}>{STATUS_LABEL[a.status]}</Badge></span>
            </button>
          ))}
        </Card>
      )}

      {business.careTypes.includes("event") && (
        <Card className="mb-6 divide-y divide-line">
          <div className="flex items-center justify-between px-4 py-3"><h2 className="font-semibold">{bake ? "Orders" : "Jobs today"}</h2><Link href={`/dashboard/${business.id}/${bake ? "orders" : "jobs"}?date=${date}`} className="text-sm underline">{bake ? "Orders & bake list" : "Open jobs"}</Link></div>
          {!events.length && <p className="px-4 py-6 text-sm text-muted">{bake ? "No orders for this day." : "No installs or takedowns on this day."}</p>}
          {events.map((a) => (
            <button key={a.id} onClick={() => setOpen(a)} className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left text-sm hover:bg-tint">
              <span className="min-w-0"><span className="font-semibold">{a.client?.firstName} {a.client?.lastName}</span> · {bake ? (a.fulfillment === "delivery" ? `Delivery to ${a.address ?? "address on file"}` : "Pickup") : a.address ?? a.client?.address ?? "No address"}
                <span className="block truncate text-muted">{a.parentId ? "Takedown" : (a.items ?? []).filter((i: any) => i.amount > 0 && !/^(Tax|Discount)/.test(i.name) && (!bake || i.serviceId)).map((i: any) => `${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.name}`).join(", ")}</span></span>
              <span className="flex shrink-0 items-center gap-3 text-muted">{a.startsAt ? timeIn(a.startsAt, tz) : "Any time"}{!a.parentId && ` · ${money(a.subtotal)}`}<Badge tone={statusTone(a.status)}>{STATUS_LABEL[a.status]}</Badge></span>
            </button>
          ))}
        </Card>
      )}

      {business.careTypes.includes("rental") && (
        <Card className="divide-y divide-line">
          <div className="flex items-center justify-between px-4 py-3"><h2 className="font-semibold">Rentals out today</h2><Link href={`/dashboard/${business.id}/deliveries`} className="text-sm underline">Open deliveries</Link></div>
          {!rentals.length && <p className="px-4 py-6 text-sm text-muted">No rentals out on this day.</p>}
          {rentals.map((a) => (
            <button key={a.id} onClick={() => setOpen(a)} className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left text-sm hover:bg-tint">
              <span className="min-w-0"><span className="font-semibold">{a.client?.firstName} {a.client?.lastName}</span> · {a.address ?? a.client?.address ?? "No address"}
                <span className="block truncate text-muted">{(a.items ?? []).filter((i: any) => i.serviceId).map((i: any) => `${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.name}`).join(", ")}</span></span>
              <span className="flex shrink-0 items-center gap-3 text-muted">{a.checkIn === date && a.checkOut === date ? "Drop-off & pickup" : a.checkIn === date ? "Drop-off" : a.checkOut === date ? "Pickup" : "Out"} · {money(a.subtotal)}<Badge tone={statusTone(a.status)}>{STATUS_LABEL[a.status]}</Badge></span>
            </button>
          ))}
        </Card>
      )}

      {stays.length > 0 && (
        <Card className="mt-6 divide-y divide-line">
          <h2 className="px-4 py-3 font-semibold">Boarding & daycare today</h2>
          {stays.map((a) => (
            <button key={a.id} onClick={() => setOpen(a)} className="flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-tint">
              <span><span className="font-semibold">{a.pets.map((p: any) => p.name).join(", ")}</span> · {a.client?.firstName} {a.client?.lastName}</span>
              <span className="flex items-center gap-3 text-muted">
                {a.careType === "boarding" ? `${a.unit?.name ?? "Unassigned"} · ${a.checkIn === date ? "Arriving" : a.checkOut === date ? "Leaving" : "Staying"}` : "Daycare"}
                <Badge tone={statusTone(a.status)}>{STATUS_LABEL[a.status]}</Badge>
              </span>
            </button>
          ))}
        </Card>
      )}

      <AppointmentPanel appt={open} onClose={() => setOpen(null)} onChanged={() => { cal.reload(); }} />
      <RentalPhoneBooking open={phone === "rental"} onClose={() => setPhone(null)} defaultDate={date} onBooked={(d) => { setPhone(null); setDate(d); cal.reload(); }} />
      <PhoneOrder open={phone === "order"} onClose={() => setPhone(null)} defaultDate={date} onDone={(d) => { setPhone(null); setDate(d); cal.reload(); }} />
      <EventPhoneBooking open={phone === "event"} onClose={() => setPhone(null)} defaultDate={date} onBooked={(d) => { setPhone(null); setDate(d); cal.reload(); }} />
      <NewBooking open={booking} onClose={() => setBooking(false)} defaultDate={date} onBooked={(d) => { setBooking(false); setDate(d); cal.reload(); }} />
    </>
  );
}

function AppointmentPanel({ appt, onClose, onChanged }: { appt: any | null; onClose: () => void; onChanged: () => void }) {
  const { business, can } = useBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cur, setCur] = useState<any | null>(appt);
  const [notes, setNotes] = useState("");
  const [tool, setTool] = useState<"checkout" | "report" | null>(null);
  useEffect(() => { setCur(appt); setNotes(appt?.staffNotes ?? ""); setError(null); }, [appt]);
  if (!cur) return null;
  const tz = business.timezone;
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      if (r?.appointment) setCur({ ...cur, ...r.appointment });
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const path = `/businesses/${business.id}/appointments/${cur.id}`;
  return (
    <Modal open={!!appt} onClose={onClose} title={`${cur.pets.map((p: any) => p.name).join(" & ")} · ${cur.ref}`} wide>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={statusTone(cur.status)}>{STATUS_LABEL[cur.status]}</Badge>
          <Badge>{cur.careType}</Badge>
          {cur.source !== "staff" && <Badge>{cur.source === "marketplace" ? "Marketplace" : "Booking link"}</Badge>}
          <Badge tone={cur.paymentStatus === "paid" ? "success" : "neutral"}>{cur.paymentStatus.replace("_", " ")}</Badge>
        </div>
        <p className="text-base font-semibold">
          {cur.careType === "grooming" ? `${timeIn(cur.startsAt, tz)} – ${timeIn(cur.endsAt, tz)} with ${cur.staff?.name ?? "—"}` : cur.careType === "scoop" ? `Yard visit · ${cur.checkIn} · ${cur.staff?.name ?? "Unassigned"}` : cur.careType === "boarding" ? `${cur.checkIn} → ${cur.checkOut} · ${cur.unit?.name ?? ""}` : `Daycare · ${cur.checkIn}`}
        </p>
        <Card className="divide-y divide-line">
          {cur.items.map((i: any) => (
            <div key={i.id} className="flex justify-between px-4 py-2.5">
              <span>{i.name} · {cur.pets.find((p: any) => p.id === i.petId)?.name}{i.quantity > 1 ? ` × ${i.quantity}` : ""}</span>
              <span>{money(i.amount)}</span>
            </div>
          ))}
          <div className="flex justify-between px-4 py-2.5 font-semibold"><span>Total</span><span>{money(cur.subtotal)}{cur.amountPaid ? ` · paid ${money(cur.amountPaid)}` : ""}</span></div>
        </Card>
        {cur.assignReason && <p className="text-xs text-muted">{cur.assignReason}</p>}
        {cur.promoCode && <p className="text-xs text-muted">Promo {cur.promoCode}: −{money(cur.promoDiscount)}</p>}
        {!["cancelled", "no_show", "skipped"].includes(cur.status) && (
          <div className="flex flex-wrap gap-2">
            {cur.paymentStatus !== "paid" && <Button size="sm" onClick={() => setTool("checkout")}>Checkout</Button>}
            {cur.pets.length > 0 && <Button size="sm" variant="secondary" onClick={() => setTool("report")}>Report card</Button>}
            {cur.careType !== "scoop" && can("front") && <RepeatButton appt={cur} onDone={onChanged} />}
          </div>
        )}
        {tool === "checkout" && <CheckoutModal appt={cur} open onClose={() => setTool(null)} onDone={() => { setCur({ ...cur, paymentStatus: "paid", status: "completed" }); onChanged(); }} />}
        {tool === "report" && <ReportCardModal appt={cur} open onClose={() => setTool(null)} />}
        <div>
          <p className="font-semibold">{cur.client?.firstName} {cur.client?.lastName}</p>
          <p className="text-muted">{[cur.client?.phone, cur.client?.email].filter(Boolean).join(" · ")}</p>
          {cur.pets.some((p: any) => p.behaviorFlags?.length) && <p className="mt-1 text-warning">⚠ {cur.pets.flatMap((p: any) => p.behaviorFlags).join(", ")}</p>}
          {cur.customerNotes && <p className="mt-2 rounded-lg bg-tint p-3">“{cur.customerNotes}”</p>}
        </div>
        <Field label="Staff notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (cur.staffNotes ?? "") && run(() => api("PATCH", path, { staffNotes: notes }))} /></Field>
        <ErrorText error={error} />
        <div className="flex flex-wrap gap-2">
          {(NEXT[cur.status] ?? []).filter((n) => n.status !== "no_show" || can("front")).map((n) => (
            <Button key={n.status} disabled={busy} variant={n.status === "no_show" ? "secondary" : "primary"} onClick={() => run(() => api("POST", `${path}/status`, { status: n.status }))}>{n.label}</Button>
          ))}
          {can("front") && ["requested", "confirmed", "checked_in"].includes(cur.status) && (
            <Button disabled={busy} variant="secondary" className="ml-auto text-danger" onClick={() => confirm("Cancel this booking? The customer won't be charged a fee.") && run(() => api("POST", `${path}/cancel`, { reason: "Cancelled by business" }))}>Cancel booking</Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function NewBooking({ open, onClose, defaultDate, onBooked }: { open: boolean; onClose: () => void; defaultDate: string; onBooked: (date: string) => void }) {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const [q, setQ] = useState("");
  const clients = useApi(open ? `${b}/clients?q=${encodeURIComponent(q)}&limit=8` : null);
  const services = useApi(open ? `${b}/services` : null);
  const team = useApi(open ? `${b}/team` : null);
  const [client, setClient] = useState<any | null>(null);
  const [petIds, setPetIds] = useState<string[]>([]);
  const [careType, setCareType] = useState<string>(business.careTypes.find((c: string) => c !== "scoop") ?? "grooming");
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [staffId, setStaffId] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [checkOut, setCheckOut] = useState(addDaysIso(defaultDate, 1));
  const [slots, setSlots] = useState<any[] | null>(null);
  const [start, setStart] = useState<{ start: string; staffId: string } | null>(null);
  const [newClient, setNewClient] = useState({ firstName: "", lastName: "", phone: "", petName: "", weightLb: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setDate(defaultDate); setCheckOut(addDaysIso(defaultDate, 1)); } }, [open, defaultDate]);

  const pets: any[] = client?.pets ?? [];
  const sizes = pets.filter((p) => petIds.includes(p.id)).map((p) => p.size);
  const catalog: any[] = (services.data?.services ?? []).filter((s: any) => s.careType === careType && s.active);

  useEffect(() => {
    setSlots(null);
    setStart(null);
    if (careType !== "grooming" || !serviceIds.length || !sizes.length) return;
    api("GET", `${b}/availability?careType=grooming&date=${date}&serviceIds=${serviceIds.join(",")}&sizes=${sizes.join(",")}${staffId ? `&staffId=${staffId}` : ""}${client?.id ? `&clientId=${client.id}` : ""}`)
      .then((r) => setSlots(r.slots)).catch((e) => setError(errMsg(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [careType, serviceIds.join(), sizes.join(), date, staffId, client?.id]);

  const quick = async () => {
    setError(null);
    try {
      const c = (await api("POST", `${b}/clients`, { firstName: newClient.firstName, lastName: newClient.lastName, phone: newClient.phone || null })).client;
      const p = (await api("POST", `${b}/clients/${c.id}/pets`, { name: newClient.petName, weightLb: Number(newClient.weightLb) || null })).pet;
      setClient({ ...c, pets: [p] });
      setPetIds([p.id]);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const book = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("POST", `${b}/appointments`, {
        careType, clientId: client.id, petIds, serviceIds,
        ...(careType === "grooming" ? { start: start!.start, staffId: start!.staffId } : careType === "boarding" ? { checkIn: date, checkOut } : { checkIn: date }),
      });
      setClient(null); setPetIds([]); setServiceIds([]); setStart(null);
      onBooked(date);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const ready = client && petIds.length && serviceIds.length && (careType !== "grooming" || start);

  return (
    <Modal open={open} onClose={onClose} title="New booking" wide>
      <div className="space-y-5 text-sm">
        {!client ? (
          <>
            <Field label="Find a client"><Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" /></Field>
            <div className="divide-y divide-line rounded-xl border border-line">
              {(clients.data?.clients ?? []).map((c: any) => (
                <button key={c.id} onClick={() => { setClient(c); setPetIds(c.pets.slice(0, 1).map((p: any) => p.id)); }} className="flex w-full justify-between px-4 py-2.5 text-left hover:bg-tint">
                  <span className="font-semibold">{c.firstName} {c.lastName}</span><span className="text-muted">{c.pets.map((p: any) => p.name).join(", ")}</span>
                </button>
              ))}
            </div>
            <details className="rounded-xl border border-line p-4">
              <summary className="cursor-pointer font-semibold">New client</summary>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Input placeholder="First name" value={newClient.firstName} onChange={(e) => setNewClient({ ...newClient, firstName: e.target.value })} />
                <Input placeholder="Last name" value={newClient.lastName} onChange={(e) => setNewClient({ ...newClient, lastName: e.target.value })} />
                <Input placeholder="Phone" value={newClient.phone} onChange={(e) => setNewClient({ ...newClient, phone: e.target.value })} />
                <Input placeholder="Pet name" value={newClient.petName} onChange={(e) => setNewClient({ ...newClient, petName: e.target.value })} />
                <Input placeholder="Pet weight (lb)" inputMode="decimal" value={newClient.weightLb} onChange={(e) => setNewClient({ ...newClient, weightLb: e.target.value })} />
                <Button disabled={!newClient.firstName || !newClient.petName} onClick={quick}>Add & continue</Button>
              </div>
            </details>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between rounded-xl bg-tint px-4 py-3">
              <span className="font-semibold">{client.firstName} {client.lastName}</span>
              <button className="underline" onClick={() => setClient(null)}>Change</button>
            </div>
            <div className="flex flex-wrap gap-2">
              {pets.map((p) => (
                <button key={p.id} aria-pressed={petIds.includes(p.id)} onClick={() => setPetIds(petIds.includes(p.id) ? petIds.filter((x) => x !== p.id) : [...petIds, p.id])}
                  className={clsx("h-9 rounded-full px-4", petIds.includes(p.id) ? "bg-ink text-white" : "border border-line")}>{p.name} · {p.size}</button>
              ))}
            </div>
            <div className="flex gap-2">
              {business.careTypes.filter((ct: string) => ct !== "scoop").map((ct: string) => (
                <button key={ct} onClick={() => { setCareType(ct); setServiceIds([]); }} className={clsx("h-9 rounded-full px-4 capitalize", careType === ct ? "bg-ink text-white" : "border border-line")}>{ct}</button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {catalog.map((s) => (
                <button key={s.id} onClick={() => setServiceIds(serviceIds.includes(s.id) ? serviceIds.filter((x) => x !== s.id) : [...serviceIds, s.id])}
                  className={clsx("rounded-xl p-3 text-left", serviceIds.includes(s.id) ? "border-2 border-ink" : "border border-line")}>
                  <p className="font-semibold">{s.name}{s.isAddon ? " (add-on)" : ""}</p>
                  <p className="text-muted">{money(s.price.medium)}{careType === "boarding" ? "/night" : ""}</p>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={careType === "boarding" ? "Check-in" : "Date"}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
              {careType === "boarding" && <Field label="Check-out"><Input type="date" value={checkOut} min={addDaysIso(date, 1)} onChange={(e) => setCheckOut(e.target.value)} /></Field>}
              {careType === "grooming" && (
                <Field label={words(business.industry).tech}>
                  <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                    <option value="">Anyone available</option>
                    {(team.data?.staff ?? []).filter((s: any) => s.active).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </Field>
              )}
            </div>
            {careType === "grooming" && slots && (
              slots.length ? (
                <div className="grid max-h-48 grid-cols-4 gap-2 overflow-y-auto">
                  {slots.some((s) => s.efficient) && <p className="col-span-4 text-xs text-muted">Green = fits the van's route best (least extra driving).</p>}
                  {slots.map((s) => (
                    <button key={s.start} onClick={() => setStart({ start: s.start, staffId: staffId || s.suggestedStaffId })} title={s.addedDriveMin != null ? `Adds about ${s.addedDriveMin} min of driving` : undefined} className={clsx("relative h-9 rounded-lg", start?.start === s.start ? "bg-ink text-white" : s.efficient ? "border-2 border-success" : "border border-line")}>{timeIn(s.start, business.timezone)}</button>
                  ))}
                </div>
              ) : <p className="text-muted">No openings that day for that groomer and length{client?.lat != null ? ", counting drive time to this client" : ""}.</p>
            )}
          </>
        )}
        <ErrorText error={error} />
        {client && <Button disabled={!ready || busy} className="w-full" onClick={book}>{busy ? "Booking…" : "Book it"}</Button>}
      </div>
    </Modal>
  );
}

/** "Repeat every N weeks": books the same pets, services, groomer and time; shows what moved or was skipped. */
function RepeatButton({ appt, onDone }: { appt: any; onDone: () => void }) {
  const { business } = useBusiness();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ everyWeeks: 6, count: 4 });
  const [res, setRes] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const b = `/businesses/${business.id}/appointments/${appt.id}`;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => { setOpen(true); setRes(null); }}>{appt.seriesId ? "Repeating ↻" : "Repeat"}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Repeat this visit">
        {res ? (
          <div className="space-y-2 text-sm">
            <p className="font-semibold text-success">Booked {res.created.length} visit{res.created.length === 1 ? "" : "s"}.</p>
            {res.created.map((a: any) => <p key={a.id}>{a.startsAt ? `${new Date(a.startsAt).toLocaleString([], { timeZone: business.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · ${a.staff?.name ?? ""}` : `${a.checkIn}${a.checkOut ? ` → ${a.checkOut}` : ""}${a.unit ? ` · ${a.unit.name}` : ""}`}</p>)}
            {res.skipped.length > 0 && <p className="text-warning">No room on {res.skipped.join(", ")}.</p>}
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Every (weeks)"><Input type="number" min={1} max={26} value={f.everyWeeks} onChange={(e) => setF({ ...f, everyWeeks: Number(e.target.value) })} /></Field>
              <Field label="How many more"><Input type="number" min={1} max={26} value={f.count} onChange={(e) => setF({ ...f, count: Number(e.target.value) })} /></Field>
            </div>
            <p className="text-muted">{appt.careType === "grooming" ? "Same time and groomer each time. If that's taken, we pick the nearest open time that day." : "Same pets and length of stay, moved by that many weeks. Dates with no room are skipped."}</p>
            <ErrorText error={error} />
            <div className="flex gap-2">
              <Button className="flex-1" onClick={async () => { setError(null); try { setRes(await api("POST", `${b}/repeat`, f)); onDone(); } catch (e) { setError(errMsg(e)); } }}>Book them</Button>
              {appt.seriesId && <Button variant="secondary" onClick={async () => { if (!confirm("Cancel all later visits in this series?")) return; await api("POST", `${b}/cancel-series`, {}); setOpen(false); onDone(); }}>Cancel series</Button>}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
