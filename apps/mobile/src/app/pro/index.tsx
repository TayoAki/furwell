import { router, useFocusEffect } from "expo-router";
import { BedDouble, Sparkles, CalendarX, ChevronLeft, ChevronRight, Clock, Home, PawPrint, Route } from "lucide-react-native";
import { isMobileKind } from "@/pro/field";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { Card } from "@/components/ui/Card";
import { Chip, ChipRow } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Screen } from "@/components/ui/Screen";
import { Text } from "@/components/ui/Text";
import { addDays, dayLabel, money, pro, proError, STATUS, timeIn, todayIn } from "@/pro/api";
import { usePro } from "@/pro/state";
import { colors, radius, SIDE } from "@/theme/tokens";

export default function ProToday() {
  const { current, businesses, choose, user, signOut } = usePro();
  const tz = current?.timezone ?? "UTC";
  const [date, setDate] = useState(() => todayIn(tz));
  const [data, setData] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!current) return;
    setLoading(true); setErr(null);
    try { setData(await pro("GET", `/businesses/${current.id}/calendar?date=${date}`)); } catch (e) { setErr(proError(e)); } finally { setLoading(false); }
  }, [current, date]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!current) {
    return (
      <Screen>
        <EmptyState icon={Home} title="No business yet" body={`${user?.email} isn't on a Furwell team. Ask the owner to invite this email, or sign up your business on the web dashboard.`} action="Sign out" onAction={signOut} />
      </Screen>
    );
  }

  const appts: any[] = (data?.appointments ?? []).filter((a: any) => a.status !== "cancelled");
  const grooming = appts.filter((a) => a.careType === "grooming");
  const yard = appts.filter((a) => a.careType === "scoop" && a.status !== "skipped");
  const stays = appts.filter((a) => a.careType === "boarding" || a.careType === "daycare");
  const booked = grooming.reduce((s, a) => s + a.subtotal, 0);

  return (
    <Screen refreshing={loading} onRefresh={load}>
      <View style={{ paddingHorizontal: SIDE, marginTop: 24, gap: 4 }}>
        <Text variant="caption" tone="muted">{current.name}</Text>
        <Text variant="display" accessibilityRole="header">{date === todayIn(tz) ? "Today" : dayLabel(date).split(",")[0]}</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: SIDE - 8, marginTop: 8 }}>
        <Pressable accessibilityLabel="Previous day" onPress={() => setDate(addDays(date, -1))} style={{ padding: 10 }}><ChevronLeft color={colors.text} /></Pressable>
        <Pressable onPress={() => setDate(todayIn(tz))}><Text variant="bodyStrong">{dayLabel(date)}</Text></Pressable>
        <Pressable accessibilityLabel="Next day" onPress={() => setDate(addDays(date, 1))} style={{ padding: 10 }}><ChevronRight color={colors.text} /></Pressable>
      </View>
      {businesses.length > 1 && (
        <ChipRow>{businesses.map((b) => <Chip key={b.id} selected={b.id === current.id} onPress={() => choose(b.id)}>{b.name}</Chip>)}</ChipRow>
      )}
      {isMobileKind(current.kind) && (
        <Pressable onPress={() => router.push("/pro/route")} accessibilityRole="button" style={{ marginHorizontal: SIDE, marginTop: 8, flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.primary, borderRadius: radius.card, padding: 14 }}>
          <Route color={colors.onPrimary} size={20} />
          <Text variant="bodyStrong" tone="inverse" style={{ flex: 1 }}>{"Today's route"}</Text>
          <ChevronRight color={colors.onPrimary} size={18} />
        </Pressable>
      )}
      <Pressable onPress={() => router.push("/pro/assistant")} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 8, borderRadius: radius.card, padding: 12, marginHorizontal: SIDE, marginTop: 8, backgroundColor: colors.text }}>
        <Sparkles size={18} color={colors.surface} /><Text variant="captionStrong" tone="inverse">Ask the assistant</Text>
      </Pressable>
      <View style={{ flexDirection: "row", gap: 8, marginHorizontal: SIDE, marginTop: 8 }}>
        <Pressable onPress={() => router.push("/pro/team")} accessibilityRole="button" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, padding: 12, backgroundColor: colors.surface }}>
          <Clock size={18} color={colors.text} /><Text variant="captionStrong">My time & shifts</Text>
        </Pressable>
        {current.careTypes.some((c) => c === "boarding" || c === "daycare") && (
          <Pressable onPress={() => router.push("/pro/care")} accessibilityRole="button" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, padding: 12, backgroundColor: colors.surface }}>
            <BedDouble size={18} color={colors.text} /><Text variant="captionStrong">Care board</Text>
          </Pressable>
        )}
      </View>
      {err && <Text tone="danger" style={{ marginHorizontal: SIDE, marginTop: 8 }}>{err}</Text>}
      <Text variant="caption" tone="muted" style={{ marginHorizontal: SIDE, marginTop: 8, marginBottom: 8 }}>
        {[
          current.careTypes.includes("grooming") && `${grooming.length} grooming visit${grooming.length === 1 ? "" : "s"}${booked ? ` · ${money(booked)} booked` : ""}`,
          yard.length > 0 && `${yard.length} yard visit${yard.length === 1 ? "" : "s"}`,
          stays.length > 0 && `${stays.length} boarding/daycare`,
        ].filter(Boolean).join(" · ") || "Nothing booked"}
      </Text>

      {data && appts.length === 0 && <EmptyState icon={CalendarX} title="Nothing booked" body="No visits on this day." />}

      <View style={{ gap: 12 }}>
        {[...grooming, ...yard, ...stays].map((a) => {
          const st = STATUS[a.status];
          const pets = a.pets.map((p: any) => p.name).join(" & ");
          const flags = a.pets.flatMap((p: any) => p.behaviorFlags ?? []);
          return (
            <Pressable key={a.id} onPress={() => router.push({ pathname: "/pro/appointment/[id]", params: { id: a.id } })} accessibilityRole="button">
              <Card style={{ flexDirection: "row", gap: 12, borderLeftWidth: 4, borderLeftColor: a.staff?.color ?? colors.primary }}>
                <View style={{ width: 64 }}>
                  <Text variant="bodyStrong">{a.startsAt ? timeIn(a.startsAt, tz) : a.careType === "boarding" ? "Stay" : a.careType === "scoop" ? "Yard" : "Daycare"}</Text>
                  {a.endsAt && <Text variant="caption" tone="muted">{timeIn(a.endsAt, tz)}</Text>}
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong"><PawPrint size={14} color={colors.text} /> {a.careType === "scoop" ? `${a.client?.address ?? "Yard visit"}` : pets}</Text>
                  <Text variant="caption" tone="muted">{a.client ? `${a.client.firstName} ${a.client.lastName}` : ""}{a.staff ? ` · ${a.staff.name}` : ""}{a.unit ? ` · ${a.unit.name}` : ""}</Text>
                  <Text variant="caption" numberOfLines={1}>{a.items.map((i: any) => i.name).join(", ")}</Text>
                  {flags.length > 0 && <Text variant="captionStrong" tone="warning">⚠ {flags.join(", ")}</Text>}
                </View>
                <View style={{ alignSelf: "flex-start", backgroundColor: a.status === "requested" ? colors.warningTint : colors.selectedTint, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 }}>
                  <Text variant="micro">{st?.label ?? a.status}</Text>
                </View>
              </Card>
            </Pressable>
          );
        })}
      </View>
      <Pressable onPress={signOut} style={{ alignSelf: "center", marginTop: 32, padding: 12 }}><Text variant="caption" tone="muted">Sign out of business mode ({user?.email})</Text></Pressable>
      <Pressable onPress={() => router.dismissTo("/")} style={{ alignSelf: "center", padding: 12 }}><Text variant="caption" tone="muted">Back to the customer app</Text></Pressable>
    </Screen>
  );
}
