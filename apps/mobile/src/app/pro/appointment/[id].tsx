import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams } from "expo-router";
import { Camera, KeyRound, MessageSquare, Navigation, PawPrint, Phone, SkipForward } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Card, Divider } from "@/components/ui/Card";
import { Screen } from "@/components/ui/Screen";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { Toast } from "@/components/ui/Toast";
import { TopBar } from "@/components/ui/TopBar";
import { money, pro, proError, STATUS, timeIn, uploadPhoto } from "@/pro/api";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { currentLocation, navigateTo, smsCompose } from "@/pro/field";
import { usePro } from "@/pro/state";
import { colors, radius, SIDE } from "@/theme/tokens";

const sms = smsCompose;
const SKIP_REASONS = ["Gate was locked", "Dog was out in the yard", "Bad weather", "Couldn't get access"];

export default function ProAppointment() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { current } = usePro();
  const b = `/businesses/${current!.id}`;
  const tz = current!.timezone;
  const [a, setA] = useState<any | null>(null);
  const [petInfo, setPetInfo] = useState<Record<string, any>>({});
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: "danger" | "success" } | null>(null);
  const [skipping, setSkipping] = useState(false);
  const [paying, setPaying] = useState(false);
  const [tipPct, setTipPct] = useState(0);
  const [bill, setBill] = useState<any | null>(null);
  const [carding, setCarding] = useState(false);
  const [card, setCard] = useState({ mood: "great", notes: "", weeks: "6", photos: [] as string[] });

  const load = useCallback(async () => {
    try {
      const r = await pro("GET", `${b}/appointments/${id}`);
      setA(r.appointment);
      setNotes(r.appointment.staffNotes ?? "");
      // Full pet records (grooming notes, vaccines) come from the client file, if this role can see it.
      pro("GET", `${b}/clients/${r.appointment.clientId}`).then((c) => setPetInfo(Object.fromEntries(c.pets.map((p: any) => [p.id, p])))).catch(() => {});
    } catch (e) { setToast({ msg: proError(e), tone: "danger" }); }
  }, [b, id]);
  // Fetching on mount; setState happens after the await, not synchronously.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); await load(); if (ok) setToast({ msg: ok, tone: "success" }); } catch (e) { setToast({ msg: proError(e), tone: "danger" }); } finally { setBusy(null); }
  };

  const photo = (petId: string) => act(`photo-${petId}`, async () => {
    const cam = await ImagePicker.requestCameraPermissionsAsync();
    const res = cam.granted
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7, allowsEditing: true, aspect: [1, 1] })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7, allowsEditing: true, aspect: [1, 1] });
    if (res.canceled || !res.assets[0]) return;
    const url = await uploadPhoto(current!.id, res.assets[0].uri, res.assets[0].mimeType);
    await pro("PATCH", `${b}/pets/${petId}`, { photoUrl: url });
  }, "Photo saved to the pet's file");

  /** Server texts the client when SMS is set up; otherwise hand the message to the phone's messages app. */
  const relay = (r: any, ok: string) => {
    if (r.sentVia) return setToast({ msg: ok, tone: "success" });
    if (r.message && a?.client?.phone) { sms(a.client.phone, r.message); return; }
    setToast({ msg: ok, tone: "success" });
  };
  const onMyWay = () => act("omw", async () => {
    const here = await currentLocation();
    const r = await pro("POST", `${b}/appointments/${a.id}/on-my-way`, here ?? {});
    relay(r, r.etaAt ? `Client told you'll be there ~${timeIn(r.etaAt, tz)}` : "Client told you're on the way");
  });
  const finishYard = () => act("done", async () => {
    const cam = await ImagePicker.requestCameraPermissionsAsync();
    let proof: string | null = null;
    if (cam.granted) {
      const res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.6 });
      if (!res.canceled && res.assets[0]) proof = await uploadPhoto(current!.id, res.assets[0].uri, res.assets[0].mimeType, "report_card");
    }
    const r = await pro("POST", `${b}/appointments/${a.id}/complete`, { proofPhotoUrl: proof });
    relay(r, "Done. The client got their yard-clean note.");
  });
  const skip = (reason: string) => { setSkipping(false); act("skip", async () => { const r = await pro("POST", `${b}/appointments/${a.id}/skip`, { reason }); relay(r, "Skipped. The client was told why."); }); };

  const openPay = async () => {
    setPaying(true); setTipPct(0);
    try { setBill(await pro("POST", `${b}/appointments/${a.id}/bill`, { tip: 0 })); } catch (e) { setToast({ msg: proError(e), tone: "danger" }); }
  };
  const tipFor = (pct: number) => Math.round(((bill?.subtotal ?? 0) * pct) / 100);
  const charge = (method: string) => act("pay", async () => {
    const r = await pro("POST", `${b}/appointments/${a.id}/checkout`, { tip: tipFor(tipPct), method });
    setPaying(false);
    if (r.status === "paid") setToast({ msg: `Paid · invoice #${r.invoice.number}`, tone: "success" });
    else if (r.payUrl && a.client?.phone) sms(a.client.phone, `Here's your payment link from ${current!.name}: ${r.payUrl}`);
  });
  const addPhoto = () => act("rcphoto", async () => {
    const cam = await ImagePicker.requestCameraPermissionsAsync();
    const res = cam.granted ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.6 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.6 });
    if (res.canceled || !res.assets[0]) return;
    const url = await uploadPhoto(current!.id, res.assets[0].uri, res.assets[0].mimeType, "report_card");
    setCard((c) => ({ ...c, photos: [...c.photos, url] }));
  });
  const sendCard = () => act("rc", async () => {
    const r = await pro("POST", `${b}/appointments/${a.id}/report-card`, { petId: a.pets[0]?.id ?? null, mood: card.mood, notes: card.notes, photos: card.photos, nextVisitWeeks: card.weeks ? Number(card.weeks) : null });
    setCarding(false);
    relay({ sentVia: r.delivered, message: `${a.pets[0]?.name ?? "Your pet"}'s report card: ${r.url}` }, "Report card sent");
  });

  if (!a) return <Screen header={<TopBar title="Visit" />}><Toast message={toast?.msg ?? null} onClose={() => setToast(null)} /></Screen>;
  const st = STATUS[a.status];
  const phone = a.client?.phone as string | null;
  const when = a.startsAt ? `${timeIn(a.startsAt, tz)} – ${timeIn(a.endsAt, tz)}` : a.careType === "boarding" ? `${a.checkIn} → ${a.checkOut}` : a.checkIn;

  return (
    <Screen
      header={<TopBar title={st?.label ?? a.status} />}
      overlay={<Toast message={toast?.msg ?? null} tone={toast?.tone} onClose={() => setToast(null)} />}
    >
      <View style={{ paddingHorizontal: SIDE, marginTop: 8, gap: 4 }}>
        <Text variant="title">{a.careType === "scoop" ? `${a.client?.firstName ?? ""} ${a.client?.lastName ?? ""}`.trim() || "Yard visit" : a.pets.map((p: any) => p.name).join(" & ")}</Text>
        <Text tone="muted">{when}{a.staff ? ` · ${a.staff.name}` : ""}{a.unit ? ` · ${a.unit.name}` : ""}</Text>
        <Text variant="caption" tone="muted">Ref {a.ref}</Text>
      </View>

      {a.careType === "scoop" ? (
        ["confirmed", "in_progress"].includes(a.status) && (
          <View style={{ paddingHorizontal: SIDE, marginTop: 16, gap: 8 }}>
            <Button full loading={busy === "done"} onPress={finishYard}>Done · take proof photo</Button>
            {a.status === "confirmed" && <Button full variant="secondary" loading={busy === "skip"} onPress={() => setSkipping(true)}>Skip this visit</Button>}
          </View>
        )
      ) : st?.next && (
        <View style={{ paddingHorizontal: SIDE, marginTop: 16 }}>
          <Button full loading={busy === "status"} onPress={() => act("status", () => pro("POST", `${b}/appointments/${a.id}/status`, { status: st.next!.to }))}>{st.next.label}</Button>
        </View>
      )}
      {!["cancelled", "no_show", "skipped"].includes(a.status) && (
        <View style={{ paddingHorizontal: SIDE, marginTop: 8, flexDirection: "row", gap: 8 }}>
          {a.paymentStatus !== "paid" && <Button style={{ flex: 1 }} variant="secondary" onPress={openPay}>Take payment</Button>}
          {a.pets.length > 0 && <Button style={{ flex: 1 }} variant="secondary" onPress={() => setCarding(true)}>Report card</Button>}
        </View>
      )}
      <BottomSheet open={paying} onClose={() => setPaying(false)} title="Take payment">
        <View style={{ gap: 10 }}>
          {bill && <Text variant="title">{money(bill.subtotal - bill.discount + bill.tax + tipFor(tipPct) - bill.alreadyPaid)}</Text>}
          {bill?.discount > 0 && <Text variant="caption" tone="success">Includes {money(bill.discount)} member discount</Text>}
          <View style={{ flexDirection: "row", gap: 8 }}>{[0, 15, 20, 25].map((p) => <Button key={p} variant={tipPct === p ? "primary" : "secondary"} onPress={() => setTipPct(p)}>{p ? `${p}% tip` : "No tip"}</Button>)}</View>
          {bill?.cardOnFile && <Button full loading={busy === "pay"} onPress={() => charge("card_on_file")}>{`Charge card •••• ${bill.cards?.[0]?.last4 ?? ""}`}</Button>}
          <Button full variant="secondary" loading={busy === "pay"} onPress={() => charge("cash")}>Cash</Button>
          <Button full variant="secondary" loading={busy === "pay"} onPress={() => charge("card_link")}>Text a pay link</Button>
        </View>
      </BottomSheet>
      <BottomSheet open={carding} onClose={() => setCarding(false)} title={`${a.pets[0]?.name ?? ""}'s report card`}>
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>{[["great", "Great"], ["good", "Good"], ["nervous", "Nervous"], ["difficult", "Tough day"]].map(([v, l]) => <Button key={v} variant={card.mood === v ? "primary" : "secondary"} onPress={() => setCard({ ...card, mood: v! })}>{l!}</Button>)}</View>
          <TextField label="Notes for the owner" value={card.notes} onChangeText={(t) => setCard({ ...card, notes: t })} multiline multilineHeight={90} />
          <TextField label="Come back in (weeks)" value={card.weeks} onChangeText={(t) => setCard({ ...card, weeks: t.replace(/\D/g, "") })} keyboardType="number-pad" />
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {card.photos.map((u) => <Image key={u} source={{ uri: u }} style={{ width: 56, height: 56, borderRadius: 8 }} />)}
            <Button variant="secondary" loading={busy === "rcphoto"} onPress={addPhoto}>Add photo</Button>
          </View>
          <Button full loading={busy === "rc"} onPress={sendCard}>Send report card</Button>
        </View>
      </BottomSheet>
      {a.proofPhotoUrl ? (
        <View style={{ paddingHorizontal: SIDE, marginTop: 12 }}>
          <Image source={{ uri: a.proofPhotoUrl }} style={{ width: "100%", height: 200, borderRadius: radius.card }} contentFit="cover" accessibilityLabel="Proof of service photo" />
        </View>
      ) : null}
      {a.client?.address ? (
        <>
          <SectionLabel>{a.careType === "scoop" ? "Yard" : "Address"}</SectionLabel>
          <Card style={{ gap: 6 }}>
            <Text>{a.client.address}</Text>
            {a.client.gateCode ? <Text variant="bodyStrong"><KeyRound size={14} color={colors.text} /> Gate code {a.client.gateCode}</Text> : null}
            {a.client.accessNotes ? <Text variant="caption">{a.client.accessNotes}</Text> : null}
            {a.careType === "scoop" && <Text variant="caption" tone="muted">{a.petCount} dog{a.petCount === 1 ? "" : "s"}</Text>}
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
              <Pill icon={Navigation} label="Navigate" onPress={() => navigateTo(a.client.lat != null ? { lat: a.client.lat, lng: a.client.lng } : null, a.client.address)} />
            </View>
          </Card>
        </>
      ) : null}

      {a.client && (
        <>
          <SectionLabel>Client</SectionLabel>
          <Card style={{ gap: 12 }}>
            <Text variant="bodyStrong">{a.client.firstName} {a.client.lastName}</Text>
            {phone ? (
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Pill icon={Phone} label="Call" onPress={() => Linking.openURL(`tel:${phone}`)} />
                {["confirmed", "checked_in"].includes(a.status) && <Pill icon={MessageSquare} label={a.enRouteAt ? "Resend on my way" : "On my way"} onPress={onMyWay} />}
                {a.status === "ready" && <Pill icon={MessageSquare} label="Ready for pickup" onPress={() => sms(phone, `${a.pets.map((p: any) => p.name).join(" & ")} is all done and ready for pickup!`)} />}
              </View>
            ) : <Text variant="caption" tone="muted">{a.client.email ?? "No phone on file"}</Text>}
          </Card>
        </>
      )}

      {a.pets.length > 0 && <SectionLabel>Pets</SectionLabel>}
      <View style={{ gap: 12 }}>
        {a.pets.map((p: any) => {
          const full = petInfo[p.id] ?? p;
          const today = new Date().toISOString().slice(0, 10);
          return (
            <Card key={p.id} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
                <Pressable onPress={() => photo(p.id)} accessibilityLabel={`Take a photo of ${p.name}`} style={{ width: 64, height: 64, borderRadius: radius.card, overflow: "hidden", backgroundColor: colors.placeholder, alignItems: "center", justifyContent: "center" }}>
                  {full.photoUrl ? <Image source={{ uri: full.photoUrl }} style={{ width: 64, height: 64 }} contentFit="cover" /> : <PawPrint color={colors.placeholderIcon} />}
                  <View style={{ position: "absolute", right: 4, bottom: 4, backgroundColor: colors.surface, borderRadius: 10, padding: 3 }}><Camera size={12} color={colors.text} /></View>
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{p.name}</Text>
                  <Text variant="caption" tone="muted">{[p.breed, full.weightLb && `${full.weightLb} lb`, p.size].filter(Boolean).join(" · ")}</Text>
                  {busy === `photo-${p.id}` && <Text variant="caption" tone="muted">Uploading…</Text>}
                </View>
              </View>
              {(full.behaviorFlags ?? []).length > 0 && <Text variant="captionStrong" tone="warning">⚠ {full.behaviorFlags.join(", ")}</Text>}
              {full.groomingNotes ? <Text variant="caption"><Text variant="captionStrong">Groom: </Text>{full.groomingNotes}</Text> : null}
              {full.medicalNotes ? <Text variant="caption"><Text variant="captionStrong">Medical: </Text>{full.medicalNotes}</Text> : null}
              {(full.vaccines ?? []).map((v: any) => (
                <Text key={v.name} variant="caption" tone={v.expiresOn < today ? "danger" : "muted"}>{v.name}: {v.expiresOn < today ? "expired" : "valid to"} {v.expiresOn}</Text>
              ))}
            </Card>
          );
        })}
      </View>

      <SectionLabel>Services</SectionLabel>
      <Card style={{ gap: 8 }}>
        {a.items.map((i: any) => (
          <View key={i.id} style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ flex: 1 }}>{i.name}{i.quantity > 1 ? ` × ${i.quantity}` : ""}</Text>
            <Text>{money(i.unitPrice * i.quantity)}</Text>
          </View>
        ))}
        <Divider />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Text variant="bodyStrong">Total</Text><Text variant="bodyStrong">{money(a.subtotal)}</Text></View>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Text tone="muted">Paid</Text><Text tone="muted">{money(a.amountPaid)}</Text></View>
        {a.balanceDue > 0 && <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Text tone="warning">Balance due</Text><Text tone="warning">{money(a.balanceDue)}</Text></View>}
      </Card>

      {a.customerNotes ? (<><SectionLabel>From the customer</SectionLabel><Card><Text>{a.customerNotes}</Text></Card></>) : null}

      <BottomSheet open={skipping} onClose={() => setSkipping(false)} title="Why are you skipping?">
        <View style={{ gap: 8 }}>
          {SKIP_REASONS.map((r) => <Button key={r} variant="secondary" full onPress={() => skip(r)}>{r}</Button>)}
          <Text variant="caption" tone="muted">{"The client is told the reason and isn't charged."}</Text>
        </View>
      </BottomSheet>

      <SectionLabel>{a.careType === "scoop" ? "Notes (private)" : "Groomer notes (private)"}</SectionLabel>
      <View style={{ paddingHorizontal: SIDE, gap: 8 }}>
        <TextField value={notes} onChangeText={setNotes} multiline placeholder="Blade used, behavior, what to do next time" />
        <Button variant="secondary" loading={busy === "notes"} disabled={notes === (a.staffNotes ?? "")} onPress={() => act("notes", () => pro("PATCH", `${b}/appointments/${a.id}`, { staffNotes: notes }), "Notes saved")}>Save notes</Button>
      </View>
    </Screen>
  );
}

function Pill({ icon: Icon, label, onPress }: { icon: typeof Phone; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
      <Icon size={16} color={colors.text} /><Text variant="captionStrong">{label}</Text>
    </Pressable>
  );
}
