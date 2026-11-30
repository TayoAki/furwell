import type { Tabs } from "expo-router";
import { CalendarDays, Dog, House, UserRound } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, fonts } from "@/theme/tokens";
import { Press } from "./ui/Pressable";
import { Text } from "./ui/Text";

const ICONS = { index: House, appointments: CalendarDays, dogs: Dog, profile: UserRound } as const;
const LABELS = { index: "Home", appointments: "Appointments", dogs: "Dogs", profile: "Profile" } as const;

/** The props Expo Router passes to a custom `tabBar`. */
export type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>>[0];

/** Floating pill tab bar from UI_SPEC §4 (TabBar). */
export function TabBar({ state, navigateToTab }: TabBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { paddingBottom: Math.max(12, insets.bottom) }]}>
      <View style={styles.bar}>
        {state.routes.map((route, i) => {
          const name = route.name as keyof typeof ICONS;
          const Icon = ICONS[name];
          if (!Icon) return null;
          const on = state.index === i;
          return (
            <Press
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={LABELS[name]}
              onPress={() => { if (!on) navigateToTab(route.key); }}
              style={[styles.item, on && { backgroundColor: colors.surfaceAlt }]}
            >
              <Icon size={22} color={on ? colors.primary : colors.textMuted} />
              <Text style={{ fontFamily: fonts.medium, fontSize: 11, color: on ? colors.primary : colors.textMuted }}>{LABELS[name]}</Text>
            </Press>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 20 },
  bar: {
    height: 64, borderRadius: 999, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", justifyContent: "space-around", paddingHorizontal: 6,
    shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 20, shadowOffset: { width: 0, height: 4 }, elevation: 8,
  },
  item: { height: 52, minWidth: 76, paddingHorizontal: 8, borderRadius: 999, alignItems: "center", justifyContent: "center", gap: 2 },
});
