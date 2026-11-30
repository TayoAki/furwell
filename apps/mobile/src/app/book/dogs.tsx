import { router } from "expo-router";
import { ChevronRight, Dog as DogIcon } from "lucide-react-native";
import { View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRowToggle } from "@/components/ui/ListRowToggle";
import { Press } from "@/components/ui/Pressable";
import { Screen } from "@/components/ui/Screen";
import { ScreenTitle } from "@/components/ui/ScreenTitle";
import { StickyFooter } from "@/components/ui/StickyFooter";
import { Text } from "@/components/ui/Text";
import { TopBar } from "@/components/ui/TopBar";
import { SIZE_LABEL } from "@/lib/catalog";
import { useApp } from "@/state/app";
import { colors } from "@/theme/tokens";

export default function BookDogs() {
  const { dogs, draft, setDraft } = useApp();
  const selected = draft.dogIds.filter((id) => dogs.some((d) => d.id === id));
  const toggle = (id: string, on: boolean) => setDraft({ dogIds: on ? [...selected, id] : selected.filter((x) => x !== id) });

  return (
    <Screen
      header={<TopBar close="/" />}
      footer={
        <StickyFooter caption={selected.length ? `${selected.length} dog${selected.length > 1 ? "s" : ""} selected` : "No dogs selected"}>
          <Button arrow disabled={!selected.length} onPress={() => router.push("/book/services")}>Continue</Button>
        </StickyFooter>
      }
    >
      <ScreenTitle sub="Pick every dog you're booking for.">Who&apos;s coming in?</ScreenTitle>
      {dogs.length === 0 ? (
        <EmptyState icon={DogIcon} title="No dogs yet" body="Add your dog so your groomer knows who's coming." action="Add a dog" onAction={() => router.push("/dog/new?select=1")} />
      ) : (
        <Card style={{ paddingVertical: 4 }}>
          {dogs.map((d) => (
            <View key={d.id} style={{ borderBottomWidth: 1, borderBottomColor: colors.border }}>
              <ListRowToggle title={d.name} photoUri={d.photoUri} lines={[d.breed, `${d.weightLb} lb · ${SIZE_LABEL[d.size]}`]} value={selected.includes(d.id)} onChange={(on) => toggle(d.id, on)} />
            </View>
          ))}
          <Press accessibilityRole="button" accessibilityLabel="Add a dog" onPress={() => router.push("/dog/new?select=1")} style={{ height: 52, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
            <Text variant="body">Add a dog</Text>
            <ChevronRight size={18} color={colors.textMuted} />
          </Press>
        </Card>
      )}
    </Screen>
  );
}
