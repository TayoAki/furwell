import { CircleAlert, Info } from "lucide-react-native";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radius, SIDE } from "@/theme/tokens";
import { Text } from "./Text";

export function Banner({ tone = "info", children, style }: { tone?: "info" | "warning" | "danger"; children: string; style?: StyleProp<ViewStyle> }) {
  const bg = tone === "warning" ? colors.warningTint : tone === "danger" ? colors.dangerTint : colors.selectedTint;
  const fg = tone === "warning" ? colors.warning : tone === "danger" ? colors.danger : colors.text;
  const Icon = tone === "info" ? Info : CircleAlert;
  return (
    <View style={[{ marginHorizontal: SIDE, borderRadius: radius.card, backgroundColor: bg, padding: 14, flexDirection: "row", gap: 10 }, style]}>
      <Icon size={18} color={fg} style={{ marginTop: 1 }} />
      <Text variant="caption" style={{ flex: 1, color: fg }}>{children}</Text>
    </View>
  );
}
