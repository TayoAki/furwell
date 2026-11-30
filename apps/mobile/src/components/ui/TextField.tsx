import { forwardRef, useState } from "react";
import { StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from "react-native";
import { colors, fonts, radius } from "@/theme/tokens";
import { Text } from "./Text";

type Props = TextInputProps & { label?: string; helper?: string; error?: string; trailing?: React.ReactNode; multilineHeight?: number };

export const TextField = forwardRef<TextInputInstance, Props>(function TextField({ label, helper, error, trailing, multiline, multilineHeight = 120, style, onFocus, onBlur, ...rest }, ref) {
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.danger : focused ? colors.primary : colors.borderStrong;
  return (
    <View style={style as never}>
      {label ? <Text variant="bodyStrong">{label}</Text> : null}
      {helper ? <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>{helper}</Text> : null}
      <View style={[styles.box, { borderColor, borderWidth: focused || error ? 2 : 1, marginTop: label ? 8 : 0 }, multiline && { height: multilineHeight, alignItems: "flex-start" }]}>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={colors.inputPlaceholder}
          multiline={multiline}
          textAlignVertical={multiline ? "top" : "center"}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          style={[styles.input, multiline && { height: "100%", paddingTop: 12 }]}
          {...rest}
        />
        {trailing ? <View style={{ paddingRight: 14 }}>{trailing}</View> : null}
      </View>
      {error ? <Text variant="caption" tone="danger" style={{ marginTop: 6 }}>{error}</Text> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  box: { minWidth: 0, minHeight: 48, borderRadius: radius.input, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center" },
  input: { flex: 1, minWidth: 0, width: "100%", minHeight: 44, paddingHorizontal: 13, fontFamily: fonts.regular, fontSize: 15, color: colors.text },
});
