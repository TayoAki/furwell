import { useEffect, useState } from "react";
import { Animated, type StyleProp, type ViewStyle } from "react-native";
import { colors, radius } from "@/theme/tokens";

export function Skeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const [o] = useState(() => new Animated.Value(0.6));
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(o, { toValue: 1, duration: 600, useNativeDriver: true }),
      Animated.timing(o, { toValue: 0.6, duration: 600, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [o]);
  return <Animated.View style={[{ backgroundColor: colors.skeleton, borderRadius: radius.card, opacity: o }, style]} />;
}
