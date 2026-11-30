import { PawPrint } from "lucide-react-native";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { colors } from "@/theme/tokens";

export function Placeholder({ style, icon = 64 }: { style?: StyleProp<ViewStyle>; icon?: number }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ backgroundColor: colors.placeholder, alignItems: "center", justifyContent: "center" }, style]}>
      <PawPrint size={icon} color={colors.placeholderIcon} style={{ opacity: 0.3 }} />
    </View>
  );
}
