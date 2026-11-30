import { Check, Plus } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { colors, radius } from "@/theme/tokens";
import { haptic } from "@/services/device";
import { Press } from "./Pressable";
import { Text } from "./Text";

interface Props { name: string; meta: string; description: string; price: string; selected: boolean; onToggle: () => void }

export function ServiceCard({ name, meta, description, price, selected, onToggle }: Props) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${price}`}
      accessibilityState={{ selected }}
      onPress={() => { haptic.select(); onToggle(); }}
      style={[styles.card, selected ? styles.on : styles.off]}
    >
      <Text variant="bodyStrong">{name}</Text>
      <Text variant="caption" tone="muted" style={{ marginTop: 2 }}>{meta}</Text>
      <Text variant="caption" tone="muted" numberOfLines={2} style={{ marginTop: 8 }}>{description}</Text>
      <View style={styles.row}>
        <Text variant="bodyStrong">{price}</Text>
        <View style={[styles.add, selected ? { backgroundColor: colors.primary } : { borderWidth: 1, borderColor: colors.border }]}>
          {selected ? <Check size={16} strokeWidth={2.5} color={colors.onPrimary} /> : <Plus size={16} color={colors.text} />}
        </View>
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.card },
  off: { borderWidth: 1, borderColor: colors.border, padding: 16 },
  on: { borderWidth: 2, borderColor: colors.primary, padding: 15 },
  row: { marginTop: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  add: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
});
