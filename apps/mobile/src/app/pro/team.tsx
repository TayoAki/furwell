import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Screen } from "@/components/ui/Screen";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { Toast } from "@/components/ui/Toast";
import { TopBar } from "@/components/ui/TopBar";
import { addDays, pro, proError, todayIn } from "@/pro/api";
import { currentLocation } from "@/pro/field";
import { usePro } from "@/pro/state";
import { SIDE } from "@/theme/tokens";

/** Business mode → My time: clock in/out with breaks, this week's published shifts, and time-off requests. */
export default function ProTeam() {
  const { current } = usePro();
  const b = `/businesses/${current!.id}`;
  const tz = current!.timezone;
  const [clock, setClock] = useState<any | null>(null);
  const [week, setWeek] = useState<any | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: "danger" | "success" } | null>(null);
  const [off, setOff] = useState({ from: "", to: "", reason: "" });
  const today = todayIn(tz);
  const load = useCallback(async () => {
    try {
      setClock((await pro("GET", `${b}/clock`)).open);
      setWeek(await pro("GET", `${b}/shifts?from=${today}&to=${addDays(today, 13)}`));
    } catch (e) { setToast({ msg: proError(e), tone: "danger" }); }
  }, [b, today]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); await load(); setToast({ msg: ok, tone: "success" }); } catch (e) { setToast({ msg: proError(e), tone: "danger" }); } finally { setBusy(null); }
  };
  const t = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <Screen header={<TopBar title="My time" />} refreshing={false} onRefresh={load} overlay={<Toast message={toast?.msg ?? null} tone={toast?.tone} onClose={() => setToast(null)} />}>
      <Card style={{ gap: 10, marginTop: 8 }}>
        <Text variant="title">{clock ? (clock.breakStartedAt ? "On break" : "Clocked in") : "Clocked out"}</Text>
        {clock && <Text tone="muted">Since {new Date(clock.clockIn).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" })}{clock.breakMin ? ` · ${clock.breakMin} min break` : ""}</Text>}
        {!clock ? (
          <Button full loading={busy === "in"} onPress={() => act("in", async () => { const here = await currentLocation(); await pro("POST", `${b}/clock/in`, here ?? {}); }, "Clocked in")}>Clock in</Button>
        ) : (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button style={{ flex: 1 }} variant="secondary" loading={busy === "break"} onPress={() => act("break", () => pro("POST", `${b}/clock/break`, {}), clock.breakStartedAt ? "Back from break" : "Break started")}>{clock.breakStartedAt ? "End break" : "Break"}</Button>
            <Button style={{ flex: 1 }} loading={busy === "out"} onPress={() => act("out", () => pro("POST", `${b}/clock/out`, {}), "Clocked out")}>Clock out</Button>
          </View>
        )}
      </Card>
      <SectionLabel>My shifts</SectionLabel>
      <Card style={{ gap: 6 }}>
        {(week?.shifts ?? []).length === 0 ? <Text tone="muted">No published shifts in the next two weeks.</Text> : week.shifts.map((s: any) => <Text key={s.id}>{t(s.startsAt)} – {new Date(s.endsAt).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" })}{s.role ? ` · ${s.role}` : ""}</Text>)}
      </Card>
      <SectionLabel>Time off</SectionLabel>
      <Card style={{ gap: 8 }}>
        {(week?.timeOff ?? []).slice(0, 5).map((r: any) => <Text key={r.id} variant="caption">{r.startsAt.slice(0, 10)} → {r.endsAt.slice(0, 10)} · {r.status}</Text>)}
        <TextField label="First day off (YYYY-MM-DD)" value={off.from} onChangeText={(v) => setOff({ ...off, from: v })} autoCapitalize="none" />
        <TextField label="Last day off" value={off.to} onChangeText={(v) => setOff({ ...off, to: v })} autoCapitalize="none" />
        <TextField label="Reason (optional)" value={off.reason} onChangeText={(v) => setOff({ ...off, reason: v })} />
        <Button variant="secondary" loading={busy === "off"} disabled={!/^\d{4}-\d{2}-\d{2}$/.test(off.from) || !/^\d{4}-\d{2}-\d{2}$/.test(off.to)} onPress={() => act("off", () => pro("POST", `${b}/time-off-requests`, { startsAt: new Date(`${off.from}T00:00:00`).toISOString(), endsAt: new Date(`${addDays(off.to, 1)}T00:00:00`).toISOString(), reason: off.reason }).then(() => setOff({ from: "", to: "", reason: "" })), "Request sent")}>Request time off</Button>
      </Card>
      <View style={{ height: SIDE }} />
    </Screen>
  );
}
