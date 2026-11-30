import { ArrowRight } from "lucide-react-native";
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, fonts } from "@/theme/tokens";
import { Press } from "./Pressable";
import { Text } from "./Text";

interface Props {
  children: string;
  onPress?: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  arrow?: boolean;
  full?: boolean;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function Button({ children, onPress, variant = "primary", arrow, full, disabled, loading, style, accessibilityLabel }: Props) {
  const primary = variant === "primary" || variant === "danger";
  const off = disabled || loading;
  const bg = variant === "primary" ? (disabled ? colors.disabledBg : colors.primary) : variant === "danger" ? colors.danger : variant === "ghost" ? "transparent" : colors.surface;
  const fg = primary ? colors.onPrimary : disabled ? colors.textDisabled : colors.text;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? children}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      style={[primary ? styles.primary : styles.secondary, variant === "ghost" && styles.ghost, { backgroundColor: bg }, full && { alignSelf: "stretch" }, style]}
    >
      <View style={styles.inner}>
        {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontFamily: fonts.semibold, fontSize: primary ? 15 : 13 }}>{children}</Text>}
        {arrow && !loading ? <ArrowRight size={16} color={fg} /> : null}
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  primary: { height: 48, paddingHorizontal: 24, borderRadius: 999, justifyContent: "center", alignItems: "center" },
  secondary: { height: 40, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.border, justifyContent: "center", alignItems: "center" },
  ghost: { borderWidth: 0, paddingHorizontal: 8 },
  inner: { flexDirection: "row", alignItems: "center", gap: 8 },
});
