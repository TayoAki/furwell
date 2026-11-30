import { router } from "expo-router";
import { Clock, MapPin, Phone, Star } from "lucide-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppointmentCard } from "@/components/AppointmentCard";
import { Button } from "@/components/ui/Button";
import { Avatar } from "@/components/ui/Avatar";
import { Placeholder } from "@/components/ui/Placeholder";
import { Press } from "@/components/ui/Pressable";
import { Screen } from "@/components/ui/Screen";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { Text } from "@/components/ui/Text";
import { minutesOf, timeLabel } from "@/lib/format";
import { callSalon, openDirections } from "@/services/device";
import { useApp } from "@/state/app";
import { colors, radius, SIDE } from "@/theme/tokens";

export default function Home() {
  const { catalog, appointments, user, refresh, refreshing, resetDraft } = useApp();
  const insets = useSafeAreaInsets();
  const s = catalog.salon;
  const now = new Date();
  const openNow = !s.closedWeekdays.includes(now.getDay()) && minutesOf(now) >= s.opensAt && minutesOf(now) < s.closesAt;
  const next = appointments
    .filter((a) => (a.status === "confirmed" || a.status === "action_required") && new Date(a.start) > now)
    .sort((a, b) => a.start.localeCompare(b.start))[0];
  const startBooking = () => { resetDraft(); router.push("/book/dogs"); };

  return (
    <Screen bg={colors.surface} header={<View />} refreshing={refreshing} onRefresh={refresh}>
      <Placeholder style={{ height: 240 + insets.top }} />
      <View style={{ marginTop: -20, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: colors.surface, padding: SIDE }}>
        <Text variant="caption" tone="muted">Hi {user?.name.split(" ")[0]}</Text>
        <Text variant="title" style={{ marginTop: 4 }}>{s.name}</Text>
        <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>{s.kind}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 12, flexWrap: "wrap" }}>
          <Star size={14} color={colors.primary} fill={colors.primary} />
          <Text variant="captionStrong">{s.rating}</Text>
          <Text variant="caption" tone="muted">({s.reviews}) ·</Text>
          <Clock size={14} color={openNow ? colors.success : colors.textMuted} />
          <Text variant="caption" tone={openNow ? "success" : "muted"}>{openNow ? "Open" : "Closed"}</Text>
          <Text variant="caption" tone="muted">· {openNow ? `closes ${timeLabel(s.closesAt)}` : `opens ${timeLabel(s.opensAt)}`}</Text>
        </View>
        <Press accessibilityRole="button" accessibilityLabel={`Directions to ${s.address}`} onPress={() => openDirections(s)} style={{ marginTop: 16, height: 44, borderRadius: radius.card, backgroundColor: colors.surfaceAlt, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <MapPin size={16} color={colors.text} />
          <Text variant="captionStrong" style={{ flex: 1 }}>{s.address}</Text>
          <Text variant="caption" tone="muted">Directions</Text>
        </Press>
        <View style={{ flexDirection: "row", gap: 12, marginTop: 16 }}>
          <Button style={{ flex: 1 }} onPress={startBooking}>Book a groom</Button>
          <Press accessibilityRole="button" accessibilityLabel="Call the salon" onPress={() => callSalon(s)} style={{ width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" }}>
            <Phone size={18} color={colors.text} />
          </Press>
        </View>
      </View>

      {next ? (
        <>
          <SectionLabel style={{ marginTop: 16 }}>Your next visit</SectionLabel>
          <AppointmentCard appt={next} />
        </>
      ) : null}

      <SectionLabel>About</SectionLabel>
      <Text variant="bodyRegular" style={{ marginHorizontal: SIDE }}>{s.about}</Text>
      <SectionLabel>Groomers</SectionLabel>
      <View style={{ flexDirection: "row", gap: 20, marginHorizontal: SIDE }}>
        {catalog.groomers.map((g) => (
          <View key={g.id} style={{ alignItems: "center", gap: 6 }}>
            <Avatar name={g.name} size={56} />
            <Text variant="caption">{g.name}</Text>
          </View>
        ))}
      </View>
    </Screen>
  );
}
