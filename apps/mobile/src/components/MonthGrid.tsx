import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import { dateFromISO, fmt, isoDate } from "@/lib/format";
import { colors, fonts } from "@/theme/tokens";
import { Press } from "./ui/Pressable";
import { Text } from "./ui/Text";

export function MonthGrid({ start, end, selected, isDisabled, onPick }: { start: Date; end: Date; selected: string; isDisabled: (iso: string) => boolean; onPick: (iso: string) => void }) {
  const [month, setMonth] = useState(() => { const d = dateFromISO(selected); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const first = month.getDay();
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(first).fill(null), ...Array.from({ length: count }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  while (cells.length % 7) cells.push(null);
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const canPrev = month > new Date(start.getFullYear(), start.getMonth(), 1);
  const canNext = new Date(month.getFullYear(), month.getMonth() + 1, 1) <= end;
  const todayIso = isoDate(start);
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <Press accessibilityLabel="Previous month" disabled={!canPrev} onPress={() => shift(-1)} style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center", opacity: canPrev ? 1 : 0.3 }}>
          <ChevronLeft size={20} color={colors.text} />
        </Press>
        <Text variant="bodyStrong">{fmt.monthYear(month)}</Text>
        <Press accessibilityLabel="Next month" disabled={!canNext} onPress={() => shift(1)} style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center", opacity: canNext ? 1 : 0.3 }}>
          <ChevronRight size={20} color={colors.text} />
        </Press>
      </View>
      <View style={{ flexDirection: "row" }}>
        {fmt.weekdayLetters.map((w) => <Text key={w} variant="micro" tone="muted" style={{ flex: 1, textAlign: "center", paddingBottom: 8 }}>{w}</Text>)}
      </View>
      {Array.from({ length: cells.length / 7 }, (_, r) => (
        <View key={r} style={{ flexDirection: "row" }}>
          {cells.slice(r * 7, r * 7 + 7).map((d, c) => {
            if (!d) return <View key={c} style={{ flex: 1, height: 44 }} />;
            const iso = isoDate(d);
            const out = d < start || d > end || isDisabled(iso);
            const on = iso === selected;
            return (
              <Press key={iso} accessibilityRole="button" accessibilityLabel={fmt.long(d)} accessibilityState={{ disabled: out, selected: on }} disabled={out} onPress={() => onPick(iso)} style={{ flex: 1, height: 44, alignItems: "center", justifyContent: "center" }}>
                <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: on ? colors.primary : "transparent" }}>
                  <Text style={{ fontSize: 15, fontFamily: iso === todayIso ? fonts.semibold : fonts.regular, color: on ? colors.onPrimary : out ? colors.textDisabled : colors.text }}>{d.getDate()}</Text>
                </View>
              </Press>
            );
          })}
        </View>
      ))}
    </View>
  );
}
