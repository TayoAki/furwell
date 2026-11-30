import { StyleSheet } from "react-native";
import { colors, radius } from "@/theme/tokens";
import { Press } from "./Pressable";
import { Text } from "./Text";

interface Props { weekday: string; day: number; month: string; selected?: boolean; disabled?: boolean; onPress?: () => void }

export function DateTile({ weekday, day, month, selected, disabled, onPress }: Props) {
  const tone = selected ? "inverse" : disabled ? "disabled" : "default";
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`${weekday} ${day} ${month}${disabled ? ", closed" : ""}`}
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.tile, { backgroundColor: selected ? colors.primary : colors.surface }]}
    >
      <Text variant="micro" tone={tone}>{weekday}</Text>
      <Text variant="dateNum" tone={tone}>{day}</Text>
      <Text variant="micro" tone={tone}>{month}</Text>
    </Press>
  );
}

const styles = StyleSheet.create({ tile: { width: 64, height: 88, borderRadius: radius.card, alignItems: "center", justifyContent: "center" } });
