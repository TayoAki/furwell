import { router } from "expo-router";
import { ChevronRight, Dog as DogIcon, Plus } from "lucide-react-native";
import { View } from "react-native";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Press } from "@/components/ui/Pressable";
import { Screen } from "@/components/ui/Screen";
import { Text } from "@/components/ui/Text";
import { SIZE_LABEL } from "@/lib/catalog";
import { useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";

export default function Dogs() {
  const { dogs, refresh, refreshing } = useApp();
  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <View style={{ marginHorizontal: SIDE, marginTop: 24, marginBottom: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text variant="display" accessibilityRole="header">Your dogs</Text>
        <Press accessibilityRole="button" accessibilityLabel="Add a dog" onPress={() => router.push("/dog/new")} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
          <Plus size={20} color={colors.onPrimary} />
        </Press>
      </View>
      {dogs.length === 0 ? (
        <EmptyState icon={DogIcon} title="No dogs yet" body="Add your dog so your groomer knows who's coming." action="Add a dog" onAction={() => router.push("/dog/new")} />
      ) : (
        <View style={{ gap: 12 }}>
          {dogs.map((d) => (
            <Card key={d.id} pad={false}>
              <Press accessibilityRole="button" accessibilityLabel={`Edit ${d.name}`} onPress={() => router.push(`/dog/${d.id}`)} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 16 }}>
                <Avatar name={d.name} uri={d.photoUri} size={56} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{d.name}</Text>
                  <Text variant="caption" tone="muted">{d.breed}</Text>
                  <Text variant="caption" tone="muted">{d.weightLb} lb · {SIZE_LABEL[d.size]}{d.coat ? ` · ${d.coat} coat` : ""}</Text>
                </View>
                <ChevronRight size={18} color={colors.textMuted} />
              </Press>
            </Card>
          ))}
          <View style={{ marginHorizontal: SIDE, marginTop: 8 }}>
            <Button variant="secondary" onPress={() => router.push("/dog/new")}>Add another dog</Button>
          </View>
        </View>
      )}
    </Screen>
  );
}
