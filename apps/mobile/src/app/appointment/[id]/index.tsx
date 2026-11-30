import { router, useLocalSearchParams } from "expo-router";
import { ArrowRight, CalendarClock, CalendarPlus, CalendarX, ClipboardCheck, ClipboardList, MapPin, MessageCircle, Navigation, Phone } from "lucide-react-native";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { useApptText } from "@/components/AppointmentCard";
import { ActionRow } from "@/components/ui/ActionRow";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { Button } from "@/components/ui/Button";
import { Card, Divider } from "@/components/ui/Card";
import { Press } from "@/components/ui/Pressable";
import { Screen } from "@/components/ui/Screen";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { StatusPill } from "@/components/ui/StatusPill";
import { StickyFooter } from "@/components/ui/StickyFooter";
import { Text } from "@/components/ui/Text";
import { Toast } from "@/components/ui/Toast";
import { TopBar } from "@/components/ui/TopBar";
import { addDays, duration, fmt, lineItems, minutesOf, money, timeLabel } from "@/lib/format";
import type { Appointment } from "@/lib/types";
import { addToCalendar, callSalon, haptic, messageSalon, openDirections } from "@/services/device";
import { errorMessage, useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";

export default function AppointmentDetail() {
  const { id, new: isNew } = useLocalSearchParams<{ id: string; new?: string }>();
  const { appointments } = useApp();
  const appt = appointments.find((a) => a.id === id);
  if (!appt) {
    return (
      <Screen header={<TopBar back="/appointments" />}>
        <Text variant="body" tone="muted" style={{ textAlign: "center", marginTop: 48 }}>We couldn&apos;t find that booking.</Text>
      </Screen>
    );
  }
  return <Detail appt={appt} isNew={isNew === "1"} />;
}

function Detail({ appt, isNew }: { appt: Appointment; isNew: boolean }) {
  const { catalog, dogs, cancel } = useApp();
  const t = useApptText(appt);
  const s = catalog.salon;
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: "danger" | "success" } | null>(isNew ? { msg: "You're booked! We've added reminders for you.", tone: "success" } : null);
  const closeToast = useCallback(() => setToast(null), []);
  const end = new Date(t.start.getTime() + appt.durationMin * 60000);
  const active = appt.status === "confirmed" || appt.status === "action_required";
  const groomer = catalog.groomers.find((g) => g.id === appt.groomerId);
  const items = lineItems(dogs.filter((d) => appt.dogIds.includes(d.id)), appt.serviceIds, catalog.services);
  const [lateFee, setLateFee] = useState(0);
  const openCancel = () => {
    const hoursAway = (t.start.getTime() - Date.now()) / 3600000;
    setLateFee(hoursAway < s.lateCancelHours ? Math.round((appt.total * s.lateCancelFeePct) / 100) : 0);
    setCancelOpen(true);
  };
  const multiDog = appt.dogIds.length > 1;

  const doCancel = async () => {
    setBusy(true);
    try {
      await cancel(appt.id);
      haptic.success();
      setCancelOpen(false);
      setToast({ msg: "Appointment cancelled.", tone: "success" });
    } catch (e) {
      setToast({ msg: errorMessage(e), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  const calendar = async () => {
    try {
      await addToCalendar({ title: `${t.dogNames} at ${s.name}`, start: t.start, end, location: s.fullAddress, notes: `${t.services}\nBooking ref: ${appt.ref}` });
    } catch (e) {
      setToast({ msg: errorMessage(e), tone: "danger" });
    }
  };

  return (
    <Screen
      overlay={<Toast message={toast?.msg ?? null} tone={toast?.tone} onClose={closeToast} />}
      header={<TopBar back="/appointments" />}
      footer={isNew ? <StickyFooter><Button full onPress={() => router.replace("/appointments")}>Done</Button></StickyFooter> : null}
      bottomPad={isNew ? 120 : 48}
    >
      <View style={{ marginHorizontal: SIDE, marginTop: 8 }}>
        <StatusPill status={appt.status} />
        <Text variant="display" style={{ marginTop: 16 }}>{fmt.heading(t.start)}{"\n"}at {timeLabel(minutesOf(t.start))}</Text>
        <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>{duration(appt.durationMin)} · with {groomer?.name} · {t.dogNames}</Text>
      </View>

      {appt.status === "action_required" ? (
        <Press accessibilityRole="button" onPress={() => router.push(`/appointment/${appt.id}/intake`)} style={{ marginHorizontal: SIDE, marginTop: 20, borderRadius: 12, backgroundColor: colors.warningTint, padding: 16 }}>
          <Text variant="bodyRegular" tone="warning">Fill in the intake form before the visit so your groomer is ready for {t.dogNames}.</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 12 }}>
            <Text variant="captionStrong" tone="warning">Complete now</Text>
            <ArrowRight size={14} color={colors.warning} />
          </View>
        </Press>
      ) : null}
      {appt.status === "cancelled" ? (
        <Card style={{ marginTop: 20 }}>
          <Text variant="bodyRegular">This appointment was cancelled{appt.cancellationFee ? ` with a ${money(appt.cancellationFee)} late cancellation fee` : " at no charge"}.</Text>
        </Card>
      ) : null}

      <Card style={{ marginTop: 24, paddingVertical: 8 }}>
        {active ? <ActionRow icon={CalendarPlus} label="Add to calendar" onPress={calendar} /> : null}
        <ActionRow icon={Navigation} label="Get directions" onPress={() => openDirections(s)} />
        <ActionRow icon={MessageCircle} label="Message the salon" onPress={() => messageSalon(s, `Hi! About booking ${appt.ref}: `)} />
        <ActionRow icon={Phone} label="Call the salon" onPress={() => callSalon(s)} />
      </Card>

      <SectionLabel>Overview</SectionLabel>
      <Card>
        <View style={{ gap: 12 }}>
          {items.map((i) => (
            <View key={i.dogId + i.serviceId} style={{ flexDirection: "row", justifyContent: "space-between", gap: 16 }}>
              <View style={{ flex: 1 }}>
                <Text variant="bodyRegular">{i.name}{multiDog ? <Text variant="bodyRegular" tone="muted"> · {i.dogName}</Text> : null}</Text>
                <Text variant="caption" tone="muted">{duration(i.durationMin)}</Text>
              </View>
              <Text variant="bodyRegular">{money(i.price)}</Text>
            </View>
          ))}
        </View>
        <Divider />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text variant="bodyStrong">Total</Text>
          <Text variant="bodyStrong">{money(appt.total)}</Text>
        </View>
        <Divider />
        <Text variant="caption" tone="muted">
          {appt.payment === "now" ? `Paid by card${appt.cardLast4 ? ` •••• ${appt.cardLast4}` : ""}${appt.paidAt ? ` · ${fmt.short(new Date(appt.paidAt))}` : ""}` : "Pay at the salon"}
        </Text>
        {appt.notes ? <Text variant="caption" tone="muted" style={{ marginTop: 8 }}>Your notes: {appt.notes}</Text> : null}
      </Card>

      {active ? (
        <>
          <SectionLabel>Before you come</SectionLabel>
          <Card style={{ paddingVertical: 4 }}>
            {appt.intake ? (
              <ActionRow icon={ClipboardCheck} plain chevron={false} label="Intake form" caption={`Submitted ${fmt.short(new Date(appt.intake.signedAt))}`} captionTone="success" />
            ) : (
              <ActionRow icon={ClipboardList} plain label="Intake form" caption={`Complete before ${fmt.short(addDays(t.start, -1))}`} captionTone="warning" onPress={() => router.push(`/appointment/${appt.id}/intake`)} />
            )}
          </Card>

          <SectionLabel>Changes</SectionLabel>
          <Card style={{ paddingVertical: 4 }}>
            <Text variant="caption" tone="muted" style={{ paddingTop: 12, paddingBottom: 4 }}>{s.policy}</Text>
            <ActionRow icon={CalendarClock} plain label="Reschedule" onPress={() => router.push(`/appointment/${appt.id}/reschedule`)} />
            <ActionRow icon={CalendarX} plain tone="danger" label="Cancel appointment" onPress={openCancel} />
          </Card>
        </>
      ) : null}

      <SectionLabel>Getting there</SectionLabel>
      <Card>
        <Press accessibilityRole="button" accessibilityLabel="Open in maps" onPress={() => openDirections(s)} style={{ height: 160, borderRadius: 8, backgroundColor: "#e9eef0", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          {Array.from({ length: 8 }, (_, i) => <View key={`h${i}`} style={{ position: "absolute", left: 0, right: 0, top: i * 24, height: 1, backgroundColor: "#dfe5e8" }} />)}
          {Array.from({ length: 14 }, (_, i) => <View key={`v${i}`} style={{ position: "absolute", top: 0, bottom: 0, left: i * 28, width: 1, backgroundColor: "#dfe5e8" }} />)}
          <View style={{ position: "absolute", left: -20, right: -20, top: 92, height: 12, backgroundColor: "rgba(255,255,255,0.85)", transform: [{ rotate: "-12deg" }] }} />
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}><MapPin size={22} color="#fff" /></View>
        </Press>
        <Text variant="caption" style={{ marginTop: 16 }}>{s.arrival}</Text>
        <Text variant="caption" style={{ marginTop: 4 }}>{s.fullAddress}</Text>
      </Card>
      <Text variant="caption" tone="muted" style={{ textAlign: "center", marginTop: 24 }}>Booking ref: {appt.ref}</Text>

      <BottomSheet open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel this appointment?">
        <View style={{ gap: 16 }}>
          <Text variant="bodyRegular">
            {fmt.long(t.start)} at {timeLabel(minutesOf(t.start))} for {t.dogNames}.
          </Text>
          <Card style={{ marginHorizontal: 0, backgroundColor: lateFee ? colors.warningTint : colors.surfaceAlt, borderWidth: 0 }}>
            <Text variant="bodyStrong" tone={lateFee ? "warning" : "default"}>{lateFee ? `Late cancellation fee: ${money(lateFee)}` : "No cancellation fee"}</Text>
            <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>
              {lateFee ? `It's less than ${s.lateCancelHours} hours away, so ${s.lateCancelFeePct}% of the booking is charged.` : `You're cancelling more than ${s.lateCancelHours} hours ahead.`}
              {appt.payment === "now" ? ` The rest of your ${money(appt.total)} payment is refunded to your card.` : ""}
            </Text>
          </Card>
          <Button variant="danger" full loading={busy} onPress={doCancel}>Cancel appointment</Button>
          <Button variant="ghost" full onPress={() => setCancelOpen(false)}>Keep it</Button>
        </View>
      </BottomSheet>
    </Screen>
  );
}
