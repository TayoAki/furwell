import { Image } from "expo-image";
import { View } from "react-native";
import { initials } from "@/lib/format";
import { colors, fonts } from "@/theme/tokens";
import { Text } from "./Text";

export function Avatar({ name, uri, size = 44 }: { name: string; uri?: string; size?: number }) {
  if (uri) return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" accessibilityLabel={name} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.selectedTint, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontFamily: fonts.semibold, fontSize: size * 0.36, color: colors.text }}>{initials(name)}</Text>
    </View>
  );
}
