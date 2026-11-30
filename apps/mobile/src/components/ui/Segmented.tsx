import { View } from "react-native";
import { colors, radius } from "@/theme/tokens";
import { Press } from "./Pressable";
import { Text } from "./Text";

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value?: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <View>
      <Text variant="bodyStrong" style={{ marginBottom: 8 }}>{label}</Text>
      <View style={{ flexDirection: "row", gap: 12 }}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Press key={o.value} accessibilityRole="button" accessibilityLabel={o.label} accessibilityState={{ selected: on }} onPress={() => onChange(o.value)}
              style={{ flex: 1, height: 56, borderRadius: radius.input, backgroundColor: colors.surface, borderWidth: on ? 2 : 1, borderColor: on ? colors.primary : colors.borderStrong, alignItems: "center", justifyContent: "center" }}>
              <Text variant="body">{o.label}</Text>
            </Press>
          );
        })}
      </View>
    </View>
  );
}
