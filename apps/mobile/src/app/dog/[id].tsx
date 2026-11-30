import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, Platform, View } from "react-native";
import { DogForm, dogToDraft, draftToDog, validateDog, type DogDraft } from "@/components/DogForm";
import { Button } from "@/components/ui/Button";
import { Press } from "@/components/ui/Pressable";
import { Text } from "@/components/ui/Text";
import { TopBar } from "@/components/ui/TopBar";
import { haptic } from "@/services/device";
import { errorMessage, useApp } from "@/state/app";

export default function EditDog() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { dogs, saveDog, removeDog } = useApp();
  const dog = dogs.find((d) => d.id === id);
  const [f, setF] = useState<DogDraft>(() => (dog ? dogToDraft(dog) : {}));
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!dog) return null;

  const save = async () => {
    setShow(true);
    if (Object.values(validateDog(f)).some(Boolean)) return haptic.error();
    setBusy(true);
    setError(null);
    try {
      await saveDog(draftToDog(f), dog.id);
      haptic.success();
      router.back();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const remove = () => {
    const run = async () => {
      try {
        await removeDog(dog.id);
        router.back();
      } catch (e) {
        setError(errorMessage(e));
      }
    };
    if (Platform.OS === "web") { if (window.confirm(`Remove ${dog.name}?`)) run(); return; }
    Alert.alert(`Remove ${dog.name}?`, "Their profile and notes will be deleted.", [{ text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: run }]);
  };

  return (
    <View style={{ flex: 1 }}>
      <TopBar variant="form" title={dog.name} right={
        <Press accessibilityRole="button" accessibilityLabel="Save" disabled={busy} onPress={save} style={{ height: 40, paddingHorizontal: 12, justifyContent: "center" }}>
          <Text variant="bodyStrong">{busy ? "Saving…" : "Save"}</Text>
        </Press>
      } />
      <DogForm value={f} onChange={setF} showErrors={show} footer={
        <View style={{ margin: 20, gap: 12 }}>
          {error ? <Text variant="caption" tone="danger">{error}</Text> : null}
          <Button variant="secondary" onPress={remove} accessibilityLabel={`Remove ${dog.name}`}>{`Remove ${dog.name}`}</Button>
        </View>
      } />
    </View>
  );
}
