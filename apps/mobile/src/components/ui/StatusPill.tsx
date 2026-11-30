import { CircleAlert, CircleCheck, CircleX, History } from "lucide-react-native";
import { View } from "react-native";
import type { AppointmentStatus } from "@/lib/types";
import { colors, fonts } from "@/theme/tokens";
import { Text } from "./Text";

const MAP = {
  confirmed: { bg: colors.success, fg: "#fff", label: "Confirmed", Icon: CircleCheck },
  action_required: { bg: colors.warningTint, fg: colors.warning, label: "Action required", Icon: CircleAlert },
  completed: { bg: colors.selectedTint, fg: colors.text, label: "Completed", Icon: History },
  cancelled: { bg: colors.dangerTint, fg: colors.danger, label: "Cancelled", Icon: CircleX },
} as const;

export function StatusPill({ status }: { status: AppointmentStatus }) {
  const s = MAP[status];
  return (
    <View style={{ alignSelf: "flex-start", height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: s.bg, flexDirection: "row", alignItems: "center", gap: 6 }}>
      <s.Icon size={16} color={s.fg} />
      <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: s.fg }}>{s.label}</Text>
    </View>
  );
}
