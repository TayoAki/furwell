import { ChevronRight, type LucideIcon } from "lucide-react-native";
import { View } from "react-native";
import { colors } from "@/theme/tokens";
import { Press } from "./Pressable";
import { Text } from "./Text";

interface Props { icon: LucideIcon; label: string; caption?: string; captionTone?: "muted" | "warning" | "success"; onPress?: () => void; tone?: "default" | "danger"; plain?: boolean; chevron?: boolean }

export function ActionRow({ icon: Icon, label, caption, captionTone = "muted", onPress, tone = "default", plain, chevron = true }: Props) {
  const color = tone === "danger" ? colors.danger : colors.text;
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ minHeight: 56, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 12 }}>
      {plain ? <Icon size={20} color={color} /> : (
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.selectedTint, alignItems: "center", justifyContent: "center" }}>
          <Icon size={18} color={color} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text variant="body" tone={tone === "danger" ? "danger" : "default"}>{label}</Text>
        {caption ? <Text variant="caption" tone={captionTone}>{caption}</Text> : null}
      </View>
      {chevron ? <ChevronRight size={18} color={colors.textMuted} /> : null}
    </Press>
  );
}
