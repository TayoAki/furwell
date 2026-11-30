import { Check } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Animated, Pressable, StyleSheet } from "react-native";
import { colors } from "@/theme/tokens";
import { haptic } from "@/services/device";

export function Toggle({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  const [x] = useState(() => new Animated.Value(value ? 1 : 0));
  useEffect(() => {
    Animated.timing(x, { toValue: value ? 1 : 0, duration: 150, useNativeDriver: false }).start();
  }, [value, x]);
  const bg = x.interpolate({ inputRange: [0, 1], outputRange: [colors.border, colors.primary] });
  const tx = x.interpolate({ inputRange: [0, 1], outputRange: [2, 22] });
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={() => { haptic.select(); onChange(!value); }} hitSlop={8}>
      <Animated.View style={[styles.track, { backgroundColor: bg }]}>
        <Animated.View style={[styles.knob, { transform: [{ translateX: tx }] }]}>{value ? <Check size={14} strokeWidth={3} color={colors.primary} /> : null}</Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { width: 52, height: 32, borderRadius: 16, justifyContent: "center" },
  knob: { width: 28, height: 28, borderRadius: 14, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
});
