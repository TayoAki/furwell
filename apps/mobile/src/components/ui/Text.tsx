import { Text as RNText, type TextProps } from "react-native";
import { colors, type as t } from "@/theme/tokens";

type Variant = keyof typeof t;
type Tone = "default" | "muted" | "danger" | "success" | "warning" | "inverse" | "disabled";
const toneColor: Record<Tone, string> = {
  default: colors.text,
  muted: colors.textMuted,
  danger: colors.danger,
  success: colors.success,
  warning: colors.warning,
  inverse: colors.onPrimary,
  disabled: colors.textDisabled,
};

export function Text({ variant = "body", tone = "default", style, ...rest }: TextProps & { variant?: Variant; tone?: Tone }) {
  return <RNText {...rest} style={[t[variant], { color: toneColor[tone] }, style]} />;
}
