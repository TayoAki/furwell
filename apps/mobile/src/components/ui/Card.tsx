import { View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radius, SIDE } from "@/theme/tokens";

export function Card({ children, style, pad = true }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; pad?: boolean }) {
  return (
    <View style={[{ marginHorizontal: SIDE, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: "hidden" }, pad && { padding: 16 }, style]}>
      {children}
    </View>
  );
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: 1, backgroundColor: colors.border, marginVertical: 16 }, style]} />;
}
