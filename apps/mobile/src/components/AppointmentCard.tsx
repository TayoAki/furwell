import { router } from "expo-router";
import { CalendarPlus } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { daysUntilLabel, duration, fmt, listNames, minutesOf, money, timeLabel } from "@/lib/format";
import type { Appointment } from "@/lib/types";
import { addToCalendar, openDirections } from "@/services/device";
import { useApp } from "@/state/app";
import { colors } from "@/theme/tokens";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { IconButton } from "./ui/IconButton";
import { Placeholder } from "./ui/Placeholder";
import { Press } from "./ui/Pressable";
import { StatusPill } from "./ui/StatusPill";
import { Text } from "./ui/Text";

export function useApptText(a: Appointment) {
  const { dogs, catalog } = useApp();
  const dogNames = listNames(dogs.filter((d) => a.dogIds.includes(d.id)).map((d) => d.name)) || "your dog";
  const services = catalog.services.filter((s) => a.serviceIds.includes(s.id)).map((s) => s.name).join(", ");
  const start = new Date(a.start);
  return { dogNames, services, start, when: `${fmt.short(start)} at ${timeLabel(minutesOf(start))}` };
}

export function AppointmentCard({ appt }: { appt: Appointment }) {
  const { catalog } = useApp();
  const t = useApptText(appt);
  const end = new Date(t.start.getTime() + appt.durationMin * 60000);
  return (
    <Card pad={false}>
      <Press accessibilityRole="button" accessibilityLabel={`Appointment ${t.when}`} onPress={() => router.push(`/appointment/${appt.id}`)}>
        <View>
          <Placeholder style={{ height: 96 }} icon={40} />
          <View style={styles.shade} />
          <View style={{ position: "absolute", left: 16, bottom: 12 }}>
            <Text variant="micro" style={{ color: "#fff", fontSize: 12 }}>{daysUntilLabel(appt.start)}</Text>
            <Text variant="section" style={{ color: "#fff" }}>{catalog.salon.name}</Text>
          </View>
        </View>
        <View style={{ paddingHorizontal: 16, paddingTop: 16, gap: 8 }}>
          {appt.status === "action_required" ? <StatusPill status="action_required" /> : null}
          <Text variant="body">{t.when}</Text>
          <Text variant="caption" tone="muted">{duration(appt.durationMin)} · {money(appt.total)} · {t.services} for {t.dogNames}</Text>
        </View>
      </Press>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 }}>
        <Button variant="secondary" onPress={() => openDirections(catalog.salon)}>Get directions</Button>
        <IconButton label="Add to calendar" onPress={() => addToCalendar({ title: `${t.dogNames} at ${catalog.salon.name}`, start: t.start, end, location: catalog.salon.fullAddress, notes: t.services })}>
          <CalendarPlus size={18} color={colors.text} />
        </IconButton>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  shade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.35)" },
});
