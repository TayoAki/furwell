import { router } from "expo-router";
import { CalendarDays } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import { AppointmentCard, useApptText } from "@/components/AppointmentCard";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Chip, ChipRow } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Placeholder } from "@/components/ui/Placeholder";
import { Press } from "@/components/ui/Pressable";
import { Screen } from "@/components/ui/Screen";
import { Text } from "@/components/ui/Text";
import { fmt } from "@/lib/format";
import type { Appointment } from "@/lib/types";
import { useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";

function PastRow({ appt, first }: { appt: Appointment; first: boolean }) {
  const { setDraft, dogs } = useApp();
  const t = useApptText(appt);
  const again = () => {
    setDraft({ dogIds: appt.dogIds.filter((id) => dogs.some((d) => d.id === id)), serviceIds: appt.serviceIds, date: null, slot: null, slotGroomerId: null, groomerId: null, notes: "", firstVisit: false });
    router.push("/book/services");
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: colors.border }}>
      <Press accessibilityRole="button" accessibilityLabel={`${t.dogNames}, ${t.when}`} onPress={() => router.push(`/appointment/${appt.id}`)} style={{ flex: 1, flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Placeholder style={{ width: 56, height: 56, borderRadius: 8 }} icon={20} />
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" numberOfLines={1}>{t.dogNames}</Text>
          <Text variant="caption" tone={appt.status === "cancelled" ? "danger" : "muted"} numberOfLines={1}>
            {appt.status === "cancelled" ? "Cancelled · " : ""}{fmt.short(t.start)} · {t.services}
          </Text>
        </View>
      </Press>
      <Button variant="secondary" onPress={again}>Book again</Button>
    </View>
  );
}

export default function Appointments() {
  const { appointments, refresh, refreshing, resetDraft } = useApp();
  const [tab, setTab] = useState<"upcoming" | "past">("upcoming");
  const upcoming = appointments.filter((a) => a.status === "confirmed" || a.status === "action_required").sort((a, b) => a.start.localeCompare(b.start));
  const past = appointments.filter((a) => a.status === "completed" || a.status === "cancelled").sort((a, b) => b.start.localeCompare(a.start));
  const book = () => { resetDraft(); router.push("/book/dogs"); };

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Text variant="display" accessibilityRole="header" style={{ marginHorizontal: SIDE, marginTop: 24, marginBottom: 20 }}>Appointments</Text>
      <ChipRow>
        <Chip selected={tab === "upcoming"} onPress={() => setTab("upcoming")} badge={upcoming.length}>Upcoming</Chip>
        <Chip selected={tab === "past"} onPress={() => setTab("past")}>Past</Chip>
      </ChipRow>
      <View style={{ marginTop: 20, gap: 12 }}>
        {appointments.length === 0 ? (
          <EmptyState icon={CalendarDays} title="No appointments yet" body="Your upcoming and past visits will show here." action="Book a groom" onAction={book} />
        ) : tab === "upcoming" ? (
          upcoming.length ? upcoming.map((a) => <AppointmentCard key={a.id} appt={a} />) : (
            <EmptyState icon={CalendarDays} title="Nothing booked" body="Book your dog's next groom in a few taps." action="Book a groom" onAction={book} />
          )
        ) : past.length ? (
          <Card style={{ paddingVertical: 4 }}>{past.map((a, i) => <PastRow key={a.id} appt={a} first={i === 0} />)}</Card>
        ) : (
          <Text variant="body" tone="muted" style={{ marginHorizontal: SIDE }}>No past visits yet.</Text>
        )}
      </View>
    </Screen>
  );
}
