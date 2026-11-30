import { View } from "react-native";
import { colors, radius, SIDE } from "@/theme/tokens";
import { Press } from "./Pressable";
import { Text } from "./Text";

interface Option<T extends string> { value: T; title: string; caption: string }

export function RadioCard<T extends string>({ value, options, onChange }: { value: T; options: Option<T>[]; onChange: (v: T) => void }) {
  return (
    <View accessibilityRole="radiogroup" style={{ marginHorizontal: SIDE, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: "hidden" }}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <Press
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={o.title}
            onPress={() => onChange(o.value)}
            style={{ height: 58, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}
          >
            <View>
              <Text variant="bodyStrong">{o.title}</Text>
              <Text variant="caption" tone="muted">{o.caption}</Text>
            </View>
            <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? colors.primary : colors.borderStrong, alignItems: "center", justifyContent: "center" }}>
              {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary }} /> : null}
            </View>
          </Press>
        );
      })}
    </View>
  );
}
