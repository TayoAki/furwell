import { StyleSheet } from "react-native";
import { colors } from "@/theme/tokens";
import { Press } from "./Pressable";

export function IconButton({ label, onPress, children, size = "md" }: { label: string; onPress?: () => void; children: React.ReactNode; size?: "sm" | "md" }) {
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.base, size === "sm" ? styles.sm : styles.md]}>
      {children}
    </Press>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  md: { width: 48, height: 40 },
  sm: { width: 32, height: 32 },
});
