import { RefreshControl, ScrollView, StyleSheet, View, type ScrollViewInstance, type ScrollViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "@/theme/tokens";

interface Props extends ScrollViewProps {
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Rendered above the scroll view (toasts), so it never scrolls away. */
  overlay?: React.ReactNode;
  header?: React.ReactNode;
  bg?: string;
  /** Extra bottom padding so content clears a sticky footer / tab bar. */
  bottomPad?: number;
  refreshing?: boolean;
  onRefresh?: () => void;
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
}

export function Screen({ children, footer, overlay, header, bg = colors.surfaceAlt, bottomPad = 120, refreshing, onRefresh, scrollRef, ...rest }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.root, { backgroundColor: bg }]}>
      {header ?? <View style={{ height: insets.top }} />}
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: bottomPad + insets.bottom }}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
        {...rest}
      >
        {children}
      </ScrollView>
      {footer}
      {overlay}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
