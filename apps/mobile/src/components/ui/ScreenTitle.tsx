import { View } from "react-native";
import { SIDE } from "@/theme/tokens";
import { Text } from "./Text";

export function ScreenTitle({ children, sub }: { children: string; sub?: string }) {
  return (
    <View style={{ marginHorizontal: SIDE, marginTop: 8, marginBottom: 24 }}>
      <Text variant="display" accessibilityRole="header">{children}</Text>
      {sub ? <Text variant="caption" tone="muted" style={{ marginTop: 8 }}>{sub}</Text> : null}
    </View>
  );
}
