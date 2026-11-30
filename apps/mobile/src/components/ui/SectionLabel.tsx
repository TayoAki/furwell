import type { StyleProp, TextStyle } from "react-native";
import { SIDE } from "@/theme/tokens";
import { Text } from "./Text";

export function SectionLabel({ children, style }: { children: string; style?: StyleProp<TextStyle> }) {
  return <Text variant="section" accessibilityRole="header" style={[{ marginHorizontal: SIDE, marginTop: 32, marginBottom: 12 }, style]}>{children}</Text>;
}
