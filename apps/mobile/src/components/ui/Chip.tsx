import { ScrollView, StyleSheet, View } from "react-native";
import { colors, fonts, SIDE } from "@/theme/tokens";
import { haptic } from "@/services/device";
import { Press } from "./Pressable";
import { Text } from "./Text";

export function Chip({ selected, onPress, children, badge }: { selected?: boolean; onPress?: () => void; children: string; badge?: number }) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={() => { haptic.select(); onPress?.(); }}
      style={[styles.chip, selected ? styles.on : styles.off]}
    >
      <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: selected ? colors.onPrimary : colors.text }}>{children}</Text>
      {badge !== undefined ? (
        <View style={[styles.badge, { backgroundColor: selected ? colors.onPrimary : colors.primary }]}>
          <Text style={{ fontFamily: fonts.semibold, fontSize: 11, color: selected ? colors.primary : colors.onPrimary }}>{badge}</Text>
        </View>
      ) : null}
    </Press>
  );
}

export function ChipRow({ children, trailing }: { children: React.ReactNode; trailing?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingRight: trailing ? SIDE : 0 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: SIDE }} style={{ flex: 1 }}>
        {children}
      </ScrollView>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { height: 32, paddingHorizontal: 14, borderRadius: 999, flexDirection: "row", alignItems: "center", gap: 6 },
  on: { backgroundColor: colors.primary },
  off: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  badge: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center" },
});
