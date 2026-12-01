import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Screen } from "@/components/ui/Screen";
import { Text } from "@/components/ui/Text";
import { Toast } from "@/components/ui/Toast";
import { TopBar } from "@/components/ui/TopBar";
import { pro, proError, todayIn } from "@/pro/api";
import { usePro } from "@/pro/state";
import { colors, radius } from "@/theme/tokens";
import { BedDouble } from "lucide-react-native";

const hhmm = (m: number) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")}${m < 720 ? "am" : "pm"}`;

/** Boarding/daycare care board on the phone: tick off feedings and meds as you go. */
export default function ProCare() {
  const { current } = usePro();
  const b = `/businesses/${current!.id}`;
  const day = todayIn(current!.timezone);
  const [board, setBoard] = useState<any | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: "danger" | "success" } | null>(null);
  const load = useCallback(async () => { try { setBoard(await pro("GET", `${b}/care/board?date=${day}`)); } catch (e) { setToast({ msg: proError(e), tone: "danger" }); } }, [b, day]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const log = async (p: any, t: any, outcome: string) => {
    try { await pro("POST", `${b}/care/log`, { careItemId: t.careItemId, appointmentId: p.appointmentId, day, slot: t.slot, outcome }); await load(); } catch (e) { setToast({ msg: proError(e), tone: "danger" }); }
  };
  return (
    <Screen header={<TopBar title="Care today" />} refreshing={false} onRefresh={load} overlay={<Toast message={toast?.msg ?? null} tone={toast?.tone} onClose={() => setToast(null)} />}>
      {board && board.pets.length === 0 && <EmptyState icon={BedDouble} title="No guests today" body="Boarding and daycare pets show here with their feeding and medication times." />}
      <View style={{ gap: 12, marginTop: 8 }}>
        {(board?.pets ?? []).map((p: any) => (
          <Card key={`${p.appointmentId}:${p.petId}`} style={{ gap: 8 }}>
            <Text variant="bodyStrong">{p.pet} <Text variant="caption" tone="muted">· {p.owner}</Text></Text>
            {p.tasks.length === 0 && <Text variant="caption" tone="muted">No schedule set.</Text>}
            {p.tasks.map((t: any) => (
              <View key={`${t.careItemId}:${t.slot}`} style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 8, borderRadius: radius.card, backgroundColor: t.log ? colors.surfaceAlt : t.overdue ? colors.dangerTint : "transparent" }}>
                <View style={{ flex: 1 }}>
                  <Text variant="captionStrong">{hhmm(t.slot)} · {t.kind === "medication" ? "💊" : "🍽"} {t.name}{t.amount ? ` · ${t.amount}` : ""}</Text>
                  {t.instructions ? <Text variant="caption" tone="muted">{t.instructions}</Text> : null}
                  {t.log && <Text variant="caption" tone="muted">{t.log.outcome} by {t.log.byName}</Text>}
                </View>
                {!t.log && <Button onPress={() => log(p, t, "given")}>{t.kind === "medication" ? "Given" : "Fed"}</Button>}
              </View>
            ))}
          </Card>
        ))}
      </View>
    </Screen>
  );
}
