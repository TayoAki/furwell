import { router } from "expo-router";
import { ArrowLeft, ChevronLeft, X } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "@/theme/tokens";
import { Press } from "./Pressable";
import { Text } from "./Text";

interface Props {
  back?: boolean | string;
  close?: string;
  title?: string;
  variant?: "flow" | "form";
  right?: React.ReactNode;
  bg?: string;
}

export function TopBar({ back = true, close, title, variant = "flow", right, bg }: Props) {
  const insets = useSafeAreaInsets();
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace(typeof back === "string" ? (back as never) : "/");
  };
  if (variant === "form") {
    return (
      <View style={[styles.form, { paddingTop: insets.top, backgroundColor: bg ?? colors.surface }]}>
        <View style={styles.formRow}>
          <Press accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} style={styles.round}>
            <ChevronLeft size={22} color={colors.text} />
          </Press>
          {title ? <Text variant="body">{title}</Text> : null}
          <View style={{ minWidth: 40, alignItems: "flex-end" }}>{right}</View>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: bg ?? "transparent" }}>
      <View style={styles.row}>
        {back ? (
          <Press accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} style={styles.icon}>
            <ArrowLeft size={22} color={colors.text} />
          </Press>
        ) : (
          <View style={styles.icon} />
        )}
        {title ? <Text variant="bodyStrong">{title}</Text> : null}
        {close ? (
          <Press accessibilityRole="button" accessibilityLabel="Close" onPress={() => router.dismissTo(close as never)} style={styles.icon}>
            <X size={22} color={colors.text} />
          </Press>
        ) : (
          right ?? <View style={styles.icon} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { height: 56, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  form: { zIndex: 2 },
  formRow: { height: 56, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  round: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center",
    shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2,
  },
});
