import { Check } from "lucide-react-native";
import { View } from "react-native";
import { colors } from "@/theme/tokens";
import { Press } from "./Pressable";
import { Text } from "./Text";

export function Checkbox({ value, onChange, label, error }: { value: boolean; onChange: (v: boolean) => void; label: string; error?: string }) {
  return (
    <View>
      <Press accessibilityRole="checkbox" accessibilityState={{ checked: value }} accessibilityLabel={label} onPress={() => onChange(!value)} style={{ flexDirection: "row", gap: 12, alignItems: "flex-start", paddingVertical: 4 }}>
        <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: value ? 0 : 2, borderColor: error ? colors.danger : colors.borderStrong, backgroundColor: value ? colors.primary : colors.surface, alignItems: "center", justifyContent: "center", marginTop: 1 }}>
          {value ? <Check size={14} strokeWidth={3} color="#fff" /> : null}
        </View>
        <Text variant="bodyRegular" style={{ flex: 1 }}>{label}</Text>
      </Press>
      {error ? <Text variant="caption" tone="danger" style={{ marginTop: 4, marginLeft: 34 }}>{error}</Text> : null}
    </View>
  );
}
