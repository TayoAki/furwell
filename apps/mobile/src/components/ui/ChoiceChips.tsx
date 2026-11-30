import { View } from "react-native";
import { colors, fonts } from "@/theme/tokens";
import { Press } from "./Pressable";
import { Text } from "./Text";

export function ChoiceChips({ label, value, options, onChange }: { label: string; value?: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <View>
      <Text variant="bodyStrong" style={{ marginBottom: 12 }}>{label}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {options.map((o) => {
          const on = o === value;
          return (
            <Press key={o} accessibilityRole="button" accessibilityLabel={`${label} ${o}`} accessibilityState={{ selected: on }} onPress={() => onChange(o)}
              style={{ height: 40, borderRadius: 999, paddingHorizontal: on ? 15 : 16, borderWidth: on ? 2 : 1, borderColor: on ? colors.primary : colors.borderStrong, backgroundColor: colors.surface, justifyContent: "center" }}>
              <Text style={{ fontSize: 14, fontFamily: on ? fonts.semibold : fonts.medium, color: colors.text }}>{o}</Text>
            </Press>
          );
        })}
      </View>
    </View>
  );
}
