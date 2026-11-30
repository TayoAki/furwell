import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { DogForm, draftToDog, validateDog, type DogDraft } from "@/components/DogForm";
import { Press } from "@/components/ui/Pressable";
import { Text } from "@/components/ui/Text";
import { TopBar } from "@/components/ui/TopBar";
import { View } from "react-native";
import { haptic } from "@/services/device";
import { errorMessage, useApp } from "@/state/app";

export default function NewDog() {
  const { select } = useLocalSearchParams<{ select?: string }>();
  const { saveDog, draft, setDraft } = useApp();
  const [f, setF] = useState<DogDraft>({});
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSave = !!f.name?.trim() && !!f.weight;

  const save = async () => {
    setShow(true);
    if (Object.values(validateDog(f)).some(Boolean)) return haptic.error();
    setBusy(true);
    setError(null);
    try {
      const dog = await saveDog(draftToDog(f));
      if (select === "1") setDraft({ dogIds: [...draft.dogIds, dog.id] });
      haptic.success();
      router.back();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <TopBar variant="form" title="Add a dog" right={
        <Press accessibilityRole="button" accessibilityLabel="Save" disabled={busy} onPress={save} style={{ height: 40, paddingHorizontal: 12, justifyContent: "center" }}>
          <Text variant="bodyStrong" tone={canSave ? "default" : "muted"}>{busy ? "Saving…" : "Save"}</Text>
        </Press>
      } />
      <DogForm value={f} onChange={setF} showErrors={show} footer={error ? <Text variant="caption" tone="danger" style={{ margin: 20 }}>{error}</Text> : null} />
    </View>
  );
}
