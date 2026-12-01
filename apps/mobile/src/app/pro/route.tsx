import { router, useFocusEffect } from "expo-router";
import { ChevronLeft, ChevronRight, KeyRound, MapPinOff, Navigation, Sparkles } from "lucide-react-native";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Chip, ChipRow } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Screen } from "@/components/ui/Screen";
import { Text } from "@/components/ui/Text";
import { Toast } from "@/components/ui/Toast";
import { TopBar } from "@/components/ui/TopBar";
import { addDays, dayLabel, money, pro, proError, STATUS, timeIn, todayIn } from "@/pro/api";
import { navigateTo } from "@/pro/field";
import { usePro } from "@/pro/state";
import { colors, radius, SIDE } from "@/theme/tokens";

/** The day's route: stops in driving order with drive time, ETA, gate codes, and one-tap navigation. */
export default function ProRoute() {
  const { current } = usePro();
  const b = `/businesses/${current!.id}`;
  const tz = current!.timezone;
  const [date, setDate] = useState(() => todayIn(tz));
  const [data, setData] = useState<any | null>(null);
  const [who, setWho] = useState<string | null>(current!.staffId);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: "danger" | "success" } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await pro("GET", `${b}/routes?date=${date}`)); } catch (e) { setToast({ msg: proError(e), tone: "danger" }); } finally { setLoading(false); }
  }, [b, date]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const routes: any[] = data?.routes ?? [];
  const route = routes.find((r) => r.staff.id === who) ?? routes[0];
  const next = route?.stops.find((s: any) => !["completed", "skipped"].includes(s.status));
  const optimize = async () => {
    setBusy(true);
    try {
      const r = await pro("POST", `${b}/routes/optimize`, { date, staffId: route.staff.id });
      setToast({ msg: r.after < r.before ? `Saved ${r.before - r.after} min of driving` : "Already the best order", tone: "success" });
      await load();
    } catch (e) { setToast({ msg: proError(e), tone: "danger" }); } finally { setBusy(false); }
  };

  return (
    <Screen header={<TopBar title="Route" />} refreshing={loading} onRefresh={load} overlay={<Toast message={toast?.msg ?? null} tone={toast?.tone} onClose={() => setToast(null)} />}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: SIDE - 8 }}>
        <Pressable accessibilityLabel="Previous day" onPress={() => setDate(addDays(date, -1))} style={{ padding: 10 }}><ChevronLeft color={colors.text} /></Pressable>
        <Pressable onPress={() => setDate(todayIn(tz))}><Text variant="bodyStrong">{date === todayIn(tz) ? "Today" : dayLabel(date)}</Text></Pressable>
        <Pressable accessibilityLabel="Next day" onPress={() => setDate(addDays(date, 1))} style={{ padding: 10 }}><ChevronRight color={colors.text} /></Pressable>
      </View>
      {routes.length > 1 && <ChipRow>{routes.map((r) => <Chip key={r.staff.id} selected={r.staff.id === route?.staff.id} onPress={() => setWho(r.staff.id)}>{r.staff.name}</Chip>)}</ChipRow>}

      {data && !route && <EmptyState icon={MapPinOff} title="No stops" body="Nothing on your route this day." />}
      {route && (
        <>
          <Card style={{ gap: 4, marginTop: 8 }}>
            <Text variant="bodyStrong">{route.staff.name}{route.staff.vehicle ? ` · ${route.staff.vehicle}` : ""}</Text>
            <Text variant="caption" tone="muted">{route.totals.stops} stops · {route.totals.driveMin} min driving · {route.totals.km} km · back ~{timeIn(route.totals.finish, tz)} · {money(route.totals.revenue)}</Text>
            {data.maps === "estimated" && <Text variant="micro" tone="muted">Drive times are estimates.</Text>}
            <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
              {next && <Button style={{ flex: 1 }} onPress={() => navigateTo(next.point, next.client.address)}>{`Navigate to ${next.client.name.split(" ")[0]}`}</Button>}
              {route.stops.some((s: any) => s.careType === "scoop") && <Button variant="secondary" loading={busy} onPress={optimize}>Optimize</Button>}
            </View>
          </Card>
          <View style={{ gap: 10, marginTop: 12 }}>
            {route.stops.map((s: any, i: number) => {
              const done = s.status === "completed";
              return (
                <Pressable key={s.id} onPress={() => router.push({ pathname: "/pro/appointment/[id]", params: { id: s.id } })} accessibilityRole="button">
                  <Card style={{ flexDirection: "row", gap: 12, opacity: done ? 0.55 : 1 }}>
                    <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: done ? colors.textDisabled : route.staff.color, alignItems: "center", justifyContent: "center" }}>
                      <Text variant="captionStrong" tone="inverse">{i + 1}</Text>
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                        <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>{s.client.name}{s.pets.length ? ` · ${s.pets.join(", ")}` : ""}</Text>
                        <View style={{ backgroundColor: colors.selectedTint, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 }}><Text variant="micro">{STATUS[s.status]?.label ?? s.status}</Text></View>
                      </View>
                      <Text variant="caption" tone="muted" numberOfLines={1}>{s.client.address ?? "No address"}</Text>
                      <Text variant="caption">
                        <Navigation size={11} color={colors.textMuted} /> {s.driveMin} min · {s.fixedStart ? `booked ${timeIn(s.fixedStart, tz)}` : `~${timeIn(s.arrive, tz)}`}{s.late ? "  ⚠ running late" : ""}
                      </Text>
                      {s.client.gateCode ? <Text variant="captionStrong"><KeyRound size={11} color={colors.text} /> Gate {s.client.gateCode}</Text> : null}
                    </View>
                  </Card>
                </Pressable>
              );
            })}
          </View>
        </>
      )}
    </Screen>
  );
}
