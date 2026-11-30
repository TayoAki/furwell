import { X } from "lucide-react-native";
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radius } from "@/theme/tokens";
import { Text } from "./Text";

export function Toast({ message, tone = "danger", onClose }: { message: string | null; tone?: "danger" | "success"; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onClose, 5000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  if (!message) return null;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: Math.max(12, insets.top) }]}>
      <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={[styles.toast, { backgroundColor: tone === "danger" ? colors.danger : colors.success }]}>
        <Text style={{ flex: 1, color: "#fff", fontFamily: "Inter_500Medium", fontSize: 14, lineHeight: 20 }}>{message}</Text>
        <Pressable accessibilityLabel="Dismiss" onPress={onClose} hitSlop={10}><X size={18} color="#fff" /></Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 12, right: 12, zIndex: 50 },
  toast: { borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 12, flexDirection: "row", gap: 12, alignItems: "flex-start", shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 10, elevation: 6 },
});
