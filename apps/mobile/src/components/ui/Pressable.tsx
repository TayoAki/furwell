import { Pressable as RNPressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

/** Pressable with the spec's pressed state (opacity .85). */
export function Press({ style, ...rest }: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle> }) {
  return <RNPressable {...rest} style={({ pressed }) => [style, pressed && { opacity: 0.85 }, rest.disabled && { opacity: 1 }]} />;
}
