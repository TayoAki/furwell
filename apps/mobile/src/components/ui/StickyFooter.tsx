import { useEffect, useState } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, SIDE } from "@/theme/tokens";
import { Text } from "./Text";

export function StickyFooter({ total, caption, children, animate }: { total?: string; caption?: string; children: React.ReactNode; animate?: boolean }) {
  const insets = useSafeAreaInsets();
  const [y] = useState(() => new Animated.Value(animate ? 100 : 0));
  useEffect(() => {
    if (animate) Animated.timing(y, { toValue: 0, duration: 200, useNativeDriver: true }).start();
  }, [animate, y]);
  return (
    <Animated.View style={[styles.wrap, { paddingBottom: Math.max(16, insets.bottom), transform: [{ translateY: y }] }]}>
      {total || caption ? (
        <View style={{ flexShrink: 1 }}>
          {total ? <Text variant="section" style={{ fontFamily: "Inter_700Bold" }}>{total}</Text> : null}
          {caption ? <Text variant="caption" tone="muted" numberOfLines={1}>{caption}</Text> : null}
        </View>
      ) : null}
      <View style={!total && !caption ? { flex: 1 } : undefined}>{children}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border,
    paddingHorizontal: SIDE, paddingTop: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16,
  },
});
