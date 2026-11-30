import { StyleSheet } from "react-native";
import { colors, radius } from "@/theme/tokens";
import { haptic } from "@/services/device";
import { Press } from "./Pressable";
import { Text } from "./Text";

export function SlotRow({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      onPress={() => { haptic.select(); onPress?.(); }}
      style={[styles.row, selected ? { borderWidth: 2, borderColor: colors.primary, paddingHorizontal: 15 } : { borderWidth: 1, borderColor: colors.border }]}
    >
      <Text variant="body">{label}</Text>
    </Press>
  );
}

const styles = StyleSheet.create({ row: { height: 52, borderRadius: radius.card, backgroundColor: colors.surface, paddingHorizontal: 16, justifyContent: "center" } });
